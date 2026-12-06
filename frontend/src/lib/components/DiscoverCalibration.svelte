<script lang="ts">
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { MUTATION_FAMILY_IDS, MUTATION_LABELS } from '#lib/analysis/typosquat-generator.ts';
  import {
    buildLookalikeCalibration,
    LOOKALIKE_CALIBRATION_DISPOSITIONS,
    LOOKALIKE_CALIBRATION_INPUT_SCHEMA,
    LOOKALIKE_CALIBRATION_VERSION,
    MAX_LOOKALIKE_CALIBRATION_FAMILIES,
    type LookalikeCalibrationDisposition,
  } from '../../../../packages/investigation/lookalike-calibration.mts';

  type Candidate = Readonly<{ domain: string; mutationTypes: readonly string[] }>;
  let { selection }: { selection: readonly Candidate[] } = $props();
  const sampleLimit = 30;
  const familyLabels: Readonly<Record<string, string>> = MUTATION_LABELS;
  const dispositions = {
    suspicious: 'Suspicious', confirmed_abuse: 'Confirmed abuse', false_positive: 'False positive',
    expected: 'Expected', closed_no_action: 'Closed without action',
  } satisfies Record<LookalikeCalibrationDisposition, string>;
  let sample = $state.raw<readonly Candidate[]>([]);
  let labels = $state<Record<string, LookalikeCalibrationDisposition | ''>>({});
  let omitted = $state(0);
  let started = $state(false);
  const eligible = (candidate: Candidate) => candidate.mutationTypes.length > 0
    && candidate.mutationTypes.length <= MAX_LOOKALIKE_CALIBRATION_FAMILIES
    && candidate.mutationTypes.every(id => MUTATION_FAMILY_IDS.includes(id));
  const labelled = $derived(sample.filter(candidate => labels[candidate.domain]));
  const input = $derived(JSON.stringify({
    schema: LOOKALIKE_CALIBRATION_INPUT_SCHEMA,
    version: LOOKALIKE_CALIBRATION_VERSION,
    records: labelled.map((candidate, index) => ({
      id: `sample-${index + 1}`,
      mutationFamilies: candidate.mutationTypes,
      disposition: labels[candidate.domain],
    })),
  }, null, 2));
  const preview = $derived(labelled.length ? buildLookalikeCalibration(input) : null);

  function startSample() {
    if (selection.length < 1 || selection.length > sampleLimit) return;
    sample = selection.filter(eligible);
    omitted = selection.length - sample.length;
    labels = {};
    started = true;
  }
</script>

<details class="calibration">
  <summary>Calibrate lookalike review yield</summary>
  <div class="body">
    <p>Choose up to {sampleLimit} generated candidates and label only those you’ve reviewed. Changing the list selection does not change a sample you already started.</p>
    <div><button type="button" class="btn" onclick={startSample} disabled={!selection.length || selection.length > sampleLimit}>
      {started ? 'Replace sample with current selection' : 'Start sample from selection'} ({selection.length})
    </button></div>
    {#if started}
      <p role="status">{labelled.length} labelled of {sample.length} eligible.{#if omitted} {omitted} excluded because their generation families could not be represented in the dataset.{/if}</p>
      {#if sample.length}
        <ul class="labels" aria-label="Candidates in calibration sample">
          {#each sample as candidate (candidate.domain)}
            <li><label>
              <span><strong>{candidate.domain}</strong><small>{candidate.mutationTypes.map(id => familyLabels[id] ?? id).join(' · ')}</small></span>
              <select aria-label={`Calibration disposition for ${candidate.domain}`} value={labels[candidate.domain] ?? ''}
                onchange={event => { labels[candidate.domain] = event.currentTarget.value as LookalikeCalibrationDisposition | ''; }}>
                <option value="">Not labelled</option>
                {#each LOOKALIKE_CALIBRATION_DISPOSITIONS as value}<option {value}>{dispositions[value]}</option>{/each}
              </select>
            </label></li>
          {/each}
        </ul>
      {/if}
    {/if}
    {#if preview}
      <div class="summary">
        <h3>Reviewed sample by family</h3>
        <p>A candidate can contribute to more than one family. Counts describe this sample only and do not change rankings.</p>
        <ul>
          {#each preview.families as family (family.id)}
            <li><strong>{familyLabels[family.id] ?? family.id}</strong> · {family.reviewedCandidates} reviewed · {family.dispositions.suspicious + family.dispositions.confirmed_abuse} review leads · {family.dispositions.false_positive} false positives{family.sampleState === 'insufficient' ? ' · Small sample' : ''}</li>
          {/each}
        </ul>
        <button type="button" class="btn" onclick={() => downloadLocalFile(new Blob([input], { type: 'application/json' }), 'reviewed-candidates.json')}>Download calibration dataset</button>
        <p>The download omits unlabelled rows, domains, notes and workspace identifiers. Use <code>whoisleuth lookalike-calibrate reviewed-candidates.json</code> to summarise it offline.</p>
      </div>
    {/if}
  </div>
</details>

<style>
  .calibration{border-top:1px solid var(--border);padding:12px 0;min-width:0}
  .body,.summary{display:grid;gap:10px;min-width:0;margin-top:10px;font-size:var(--text-xs);overflow-wrap:anywhere}
  .body p,.body h3{margin:0}.body p,small{color:var(--muted)}
  .labels{list-style:none;padding:0;margin:0}.labels li{border-top:1px solid var(--border);padding:8px 0}
  label{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,12rem);gap:8px;align-items:center}
  small{display:block;margin-top:3px}select{min-width:0;max-width:100%}.summary button{justify-self:start}
  .summary ul{margin:0;padding-inline-start:1.25em}
  @media(max-width:560px){label{grid-template-columns:minmax(0,1fr)}}
</style>
