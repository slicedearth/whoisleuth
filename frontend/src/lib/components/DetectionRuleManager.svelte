<script lang="ts">
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import IncidentReplay from './IncidentReplay.svelte';
  import { parseBoundedJson } from '#lib/bounded-json.ts';
  import { createDraftRevision, restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import { failedLocalMutationOutcome, LocalRecordConflictError } from '#lib/local-mutation-outcome.ts';
  import { tick, untrack } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import {
    createDetectionRule,
    deleteDetectionRule,
    editDetectionRule,
    evaluateCasesAgainstRules,
    exportDetectionRules,
    prepareDetectionRuleImport,
    loadDetectionRules,
    previewDetectionRule,
    MAX_RULE_CONDITIONS,
    MAX_RULE_IMPORT_BYTES,
    MAX_RULE_NAME_LENGTH,
    MAX_RULE_RISK_DELTA,
    MAX_RULE_TAG_LENGTH,
    operatorsForRuleField,
    ruleFieldDefinition,
    RULE_FIELD_DEFINITIONS,
    type DetectionRule,
    type DetectionRuleCondition,
  } from '#lib/detection-rules.ts';
  import {
    MAX_STATIC_PAGE_PATTERN_PACK_BYTES,
    REVIEWED_STATIC_PAGE_PATTERN_PACKS,
    STATIC_PAGE_PATTERN_PACK_VERSION,
    reviewedStaticPagePatternPackExport,
    staticPagePatternPackRuleExport,
    validateStaticPagePatternPack,
    type StaticPagePatternPack,
  } from '#lib/analysis/static-page-pattern-packs.ts';

  let { records, initialRules = [], caseSourceState = 'ready', onselect, oncount, onchange }:{records:CaseRecord[];initialRules?:DetectionRule[];caseSourceState?:'loading'|'ready'|'unavailable';onselect?:(record:CaseRecord)=>void;oncount?:(count:number)=>void;onchange?:(rules:DetectionRule[])=>void}=$props();
  let rules=$state<DetectionRule[]>([]);
  let name=$state('');
  let riskDelta=$state(0);
  let tag=$state('');
  let match=$state<'all'|'any'>('all');
  let conditions=$state<Array<{field:string;operator:string;value:string}>>([newCondition()]);
  let message=$state('');
  let mutating=$state(false);
  let refreshRequired=$state(false);
  let nameInput=$state<HTMLInputElement>();
  type ImportPlan = Awaited<ReturnType<typeof prepareDetectionRuleImport>>;
  let pendingImport = $state.raw<{plan: ImportPlan; summary: string; origin: Element | null} | null>(null);
  let reviewHeading = $state<HTMLHeadingElement>();
  const draft=createDraftRevision(()=> 'new-rule');

  const evaluations=$derived(evaluateCasesAgainstRules(records,rules));
  const matchingEvaluations=$derived(evaluations.filter((result)=>result.matchedRules.length));
  const caseById=$derived(new Map(records.map((record)=>[record.id,record])));
  const draftConditions=$derived(conditions.map((condition)=>({
    field:condition.field,
    operator:operatorsForRuleField(condition.field).find((operator)=>operator===condition.operator)??'equals',
    value:definition(condition.field)?.kind==='number'?Number(condition.value):condition.value,
  })));
  const draftPreview=$derived(previewDetectionRule(records,rules,{name,enabled:true,match,conditions:draftConditions,riskDelta:Number(riskDelta),tag}));

  function newCondition(){return{field:'availability',operator:'equals',value:'registered'};}
  async function refresh(next?:DetectionRule[]){rules=next??await loadDetectionRules();oncount?.(rules.length);onchange?.(rules);}
  async function reconcile(next:DetectionRule[],success:string){
    try{await refresh(next);refreshRequired=false;message=success;}
    catch{refreshRequired=true;message=`${success} The view could not be refreshed. Retry the refresh; do not repeat the write.`;}
  }
  function mutationFailure(cause:unknown,fallback:string){
    if(cause instanceof LocalRecordConflictError||failedLocalMutationOutcome(cause)==='unknown')refreshRequired=true;
    message=cause instanceof Error?cause.message:fallback;
  }
  async function retryRefresh(){
    if(mutating)return;
    const origin=document.activeElement;
    mutating=true;
    try{await refresh();refreshRequired=false;message='Refreshed custom rules. Unsaved edits are unchanged.';}
    catch(cause){mutationFailure(cause,'Could not refresh custom rules.');}
    finally{mutating=false;await tick();restoreSubmittedFocus(origin,refreshRequired?document.getElementById('refresh-custom-rules'):nameInput,nameInput);}
  }
  async function restoreActionFocus(origin:Element|null,index=0){
    await tick();
    const next=rules[Math.min(index,rules.length-1)];
    const target=refreshRequired?document.getElementById('refresh-custom-rules'):origin?.isConnected?origin:(next?document.getElementById(`rule-toggle-${next.id}`):nameInput);
    restoreSubmittedFocus(origin,target as HTMLElement|null|undefined,nameInput);
  }
  function definition(field:string){return ruleFieldDefinition(field) as null|{value:string;label:string;kind:string;values?:string[];min?:number;max?:number};}
  function fieldChoice(value: string, label: string) {
    if (value === 'hasExternalFormAction') return 'External form target';
    if (value === 'hasExternalPasswordForm') return 'External password target';
    return label;
  }
  function operatorLabel(value:string){return({equals:'equals',at_least:'at least',at_most:'at most',contains:'contains',present:'is present'} as Record<string,string>)[value]??value;}
  function updateField(index:number,value:string){const operator=operatorsForRuleField(value)[0]??'equals';const item={field:value,operator,value:operator==='present'?'true':definition(value)?.kind==='boolean'?'true':definition(value)?.values?.[0]??''};conditions=conditions.map((condition,i)=>i===index?item:condition);}
  function updateOperator(index:number,value:string){conditions=conditions.map((condition,i)=>i===index?{...condition,operator:value,value:value==='present'?'true':condition.value}:condition);}
  function addCondition(){if(conditions.length<MAX_RULE_CONDITIONS){draft.changed();conditions=[...conditions,newCondition()];}}
  function removeCondition(index:number){if(conditions.length>1){draft.changed();conditions=conditions.filter((_,i)=>i!==index);}}
  function resetDraft(){name='';riskDelta=0;tag='';match='all';conditions=[newCondition()];}
  async function create(){
    if(mutating||refreshRequired)return;
    const origin=document.activeElement;
    mutating=true;
    const unchanged=draft.capture();
    const submittedName=name.trim();
    try{
      const normalizedConditions:DetectionRuleCondition[]=conditions.map((condition)=>({
        field:condition.field,
        operator:operatorsForRuleField(condition.field).find((operator)=>operator===condition.operator)??'equals',
        value:definition(condition.field)?.kind==='number'?Number(condition.value):condition.value,
      }));
      const next=await createDetectionRule({name,enabled:true,match,conditions:normalizedConditions,riskDelta:Number(riskDelta),tag});
      await reconcile(next,`Created custom rule “${submittedName}”.`);
      if(unchanged())resetDraft();
    }catch(cause){mutationFailure(cause,'Could not create the custom rule.');}
    finally{mutating=false;await tick();restoreSubmittedFocus(origin,refreshRequired?document.getElementById('refresh-custom-rules'):nameInput,nameInput);}
  }
  async function toggle(rule:DetectionRule){
    if(mutating||refreshRequired)return;
    const origin=document.activeElement;
    const submitted=$state.snapshot(rule);
    mutating=true;
    try{await reconcile(await editDetectionRule(submitted.id,{enabled:!submitted.enabled},submitted),`${submitted.enabled?'Disabled':'Enabled'} “${submitted.name}”.`);}
    catch(cause){mutationFailure(cause,'Could not update the custom rule.');}
    finally{mutating=false;await restoreActionFocus(origin);}
  }
  async function remove(rule:DetectionRule){
    if(mutating||refreshRequired||!confirm(`Delete custom rule “${rule.name}”?`))return;
    const origin=document.activeElement;
    const index=rules.findIndex((candidate)=>candidate.id===rule.id);
    const submitted=$state.snapshot(rule);
    mutating=true;
    try{await reconcile(await deleteDetectionRule(submitted.id,submitted),`Deleted “${submitted.name}”.`);}
    catch(cause){mutationFailure(cause,'Could not delete the custom rule.');}
    finally{mutating=false;await restoreActionFocus(origin,index);}
  }
  async function download(){try{await exportDetectionRules();message='Exported the custom-rule collection.';}catch(cause){message=cause instanceof Error?cause.message:'Could not export custom rules.';}}
  async function reviewImport(raw: unknown, describe: (plan: ImportPlan) => string) {
    const origin = document.activeElement;
    const plan = await prepareDetectionRuleImport(raw);
    const summary = describe(plan);
    if (!plan.replacements.length) {
      await reconcile(await plan.save(), summary);
      return;
    }
    message = '';
    pendingImport = { plan, summary, origin };
    await tick();
    reviewHeading?.focus();
  }
  async function finishImport(replace: boolean) {
    if (!pendingImport) return;
    const { plan, summary, origin } = pendingImport;
    pendingImport = null;
    try {
      if (replace) await reconcile(await plan.save(), summary);
      else message = 'Import cancelled. No custom rules were changed.';
    } catch (cause) {
      mutationFailure(cause, 'Custom-rule import failed.');
    } finally {
      mutating = false;
      await restoreActionFocus(origin);
    }
  }
  async function importFile(event:Event){
    const input=event.currentTarget as HTMLInputElement;const file=input.files?.[0];
    if(!file||mutating||refreshRequired)return;
    mutating=true;
    try{
      if(file.size>MAX_RULE_IMPORT_BYTES)throw new Error('Custom-rule imports are limited to 2 MB.');
      await reviewImport(parseBoundedJson(await file.text(),{label:'Custom-rule import',maximumBytes:MAX_RULE_IMPORT_BYTES}),result=>`Imported ${result.added} new and ${result.updated} updated custom rule${result.added+result.updated===1?'':'s'}${result.skipped?`; skipped ${result.skipped} invalid, duplicate or over-limit record${result.skipped===1?'':'s'}`:''}.`);
    }catch(cause){mutationFailure(cause,'Custom-rule import failed.');}
    finally{input.value='';mutating=!!pendingImport;}
  }
  async function installPack(pack:StaticPagePatternPack){
    if(mutating||refreshRequired)return;
    mutating=true;
    try{
      await reviewImport(reviewedStaticPagePatternPackExport(pack.id),result=>`Installed or restored ${result.added+result.updated} reviewed rule${result.added+result.updated===1?'':'s'}${result.skipped?`; skipped ${result.skipped}`:''} from “${pack.label}”. Existing built-in Risk scores were not changed.`);
    }catch(cause){mutationFailure(cause,'Could not install the reviewed pack.');}
    finally{mutating=!!pendingImport;}
  }
  async function importPackFile(event:Event){
    const input=event.currentTarget as HTMLInputElement;const file=input.files?.[0];
    if(!file||mutating||refreshRequired)return;
    mutating=true;
    try{
      if(file.size>MAX_STATIC_PAGE_PATTERN_PACK_BYTES)throw new Error('Page-pattern pack imports are limited to 256 KB.');
      const pack=validateStaticPagePatternPack(parseBoundedJson(await file.text(),{label:'Page-pattern pack import',maximumBytes:MAX_STATIC_PAGE_PATTERN_PACK_BYTES}));
      await reviewImport(staticPagePatternPackRuleExport(pack),result=>`Installed ${result.added} new and ${result.updated} updated rule${result.added+result.updated===1?'':'s'} from the validated local pack “${pack.label}”. Built-in Risk scores were not changed.`);
    }catch(cause){mutationFailure(cause,'Page-pattern pack import failed.');}
    finally{input.value='';mutating=!!pendingImport;}
  }
  function packInstalled(pack:StaticPagePatternPack){return pack.rules.every((candidate)=>rules.some((rule)=>rule.id===candidate.id));}
  function countMatches(ruleId:string){return evaluations.filter((result)=>result.matchedRules.some((item)=>item.id===ruleId)).length;}
  function conditionLabel(condition:DetectionRuleCondition){const field=definition(condition.field)?.label??condition.field;return condition.operator==='present'?`${field} is present`:`${field} ${operatorLabel(condition.operator)} ${String(condition.value)}`;}
  function openCase(caseId:string){const record=caseById.get(caseId);if(record)onselect?.(record);}

  $effect(()=>{
    const next=initialRules;
    const reportCount=oncount;
    untrack(()=>{
      rules=next;
      reportCount?.(next.length);
    });
  });
</script>

<section class="rule-builder card">
  <header class="section-head"><div><p class="eyebrow">Custom detection</p><h2>Saved rules</h2><p>Combine bounded case-evidence checks without changing the built-in risk model.</p></div><div class="top-actions toolbar"><button class="btn" type="button" onclick={download} disabled={!rules.length}>Export JSON</button><label class="btn file-btn">Import JSON<input type="file" accept="application/json,.json" onchange={importFile} disabled={mutating || refreshRequired}></label></div></header>
  {#if pendingImport}
    <section class="import-review" aria-labelledby="rule-import-title">
      <h3 id="rule-import-title" tabindex="-1" bind:this={reviewHeading}>Review custom rule replacements</h3>
      <p>{pendingImport.plan.replacements.length} saved rule{pendingImport.plan.replacements.length === 1 ? '' : 's'} would change
        and {pendingImport.plan.added} would be added.{pendingImport.plan.skipped ? ` Skipped: ${pendingImport.plan.skipped}.` : ''}</p>
      {#each pendingImport.plan.replacements as pair (pair.saved.id)}
        <div class="rule-pair">
          {#each [pair.saved, pair.incoming] as rule, index}
            <div>
              <strong>{index === 0 ? 'Saved' : 'Incoming'} · {rule.enabled ? 'Enabled' : 'Disabled'}</strong>
              <p>{rule.name}</p>
              <small>Contribution: {rule.riskDelta} · Tag: {rule.tag || 'None'} · Match {rule.match}</small>
              <ul>{#each rule.conditions as condition}<li>{conditionLabel(condition)}</li>{/each}</ul>
            </div>
          {/each}
        </div>
      {/each}
      <div class="toolbar">
        <button class="btn" type="button" onclick={() => finishImport(false)}>Cancel import</button>
        <button class="primary" type="button" onclick={() => finishImport(true)}>Replace saved rules and import</button>
      </div>
    </section>
  {/if}
  <form oninput={draft.changed} onchange={draft.changed} onsubmit={(event)=>{event.preventDefault();void create();}}>
    <div class="rule-fields">
      <label class="field">Name<input bind:this={nameInput} bind:value={name} maxlength={MAX_RULE_NAME_LENGTH} placeholder="Login page with copied assets" required></label>
      <label class="field">Match<select bind:value={match}><option value="all">All conditions</option><option value="any">Any condition</option></select></label>
      <label class="field">Custom contribution<input type="number" bind:value={riskDelta} min="0" max={MAX_RULE_RISK_DELTA} step="1"></label>
      <label class="field">Suggested tag <small>optional</small><input bind:value={tag} maxlength={MAX_RULE_TAG_LENGTH} placeholder="manual-review"></label>
    </div>
    <fieldset><legend>Conditions</legend>
      {#each conditions as condition,index}
        {const field = $derived(definition(condition.field))}
        <div class="condition-row">
          <label class="rule-field">
            <span>Field</span>
            <select value={condition.field} aria-describedby={field && fieldChoice(field.value, field.label) !== field.label ? `rule-field-${index}` : undefined}
              onchange={(event)=>updateField(index,(event.currentTarget as HTMLSelectElement).value)}>
              {#each RULE_FIELD_DEFINITIONS as option}
                <option value={option.value}>{fieldChoice(option.value, option.label)}</option>
              {/each}
            </select>
          </label>
          <label><span>Comparison</span><select value={condition.operator} onchange={(event)=>updateOperator(index,(event.currentTarget as HTMLSelectElement).value)}>{#each operatorsForRuleField(condition.field) as operator}<option value={operator}>{operatorLabel(operator)}</option>{/each}</select></label>
          {#if condition.operator!=='present'}
            <label><span>Value</span>
              {#if field?.kind==='boolean'}<select bind:value={condition.value}><option value="true">Yes</option><option value="false">No</option></select>
              {:else if field?.kind==='enum'}<select bind:value={condition.value}>{#each field.values??[] as value}<option {value}>{value.replaceAll('_',' ')}</option>{/each}</select>
              {:else}<input bind:value={condition.value} type={field?.kind==='number'?'number':'text'} min={field?.min} max={field?.max} step={field?.kind==='number'?'1':undefined} maxlength="200" required>{/if}
            </label>
          {/if}
          <button type="button" class="btn danger remove-condition" onclick={()=>removeCondition(index)} disabled={conditions.length===1}>Remove</button>
          {#if field && fieldChoice(field.value, field.label) !== field.label}
            <small class="field-description" id={`rule-field-${index}`}>{field.label}</small>
          {/if}
        </div>
      {/each}
      <button type="button" class="btn" onclick={addCondition} disabled={conditions.length>=MAX_RULE_CONDITIONS}>Add condition</button>
    </fieldset>
    <button class="primary create" type="submit" disabled={mutating || refreshRequired || !name.trim()}>Create custom rule</button>
    {#if name.trim() && draftPreview}
      <aside class="draft-preview" aria-live="polite">
        <div><strong>Preview only</strong><span>{caseSourceState === 'ready' ? `${draftPreview.matchCount} current case match${draftPreview.matchCount===1?'':'es'}` : 'Current case matches unavailable'} · custom contribution +{draftPreview.candidate.riskDelta}</span></div>
        {#if draftPreview.collisionRuleIds.length}<p class="warning">This draft overlaps {draftPreview.collisionRuleIds.length} existing rule{draftPreview.collisionRuleIds.length===1?'':'s'} by name or conditions.</p>{/if}
        {#if draftPreview.matchCount}<p>{Object.entries(draftPreview.affectedDispositionCounts).map(([value,count])=>`${count} ${value.replaceAll('_',' ')}`).join(' · ')}</p>{/if}
        <small>{draftPreview.limitation}</small>
      </aside>
    {/if}
  </form>
  {#if rules.length && draftPreview && caseSourceState === 'ready' && !refreshRequired}
    {#key JSON.stringify([rules,draftPreview.candidate])}<IncidentReplay {rules} candidate={draftPreview.candidate} />{/key}
  {/if}
</section>
{#if message}<p class="message" role="status" aria-live="polite">{message}</p>{/if}
{#if refreshRequired}<button id="refresh-custom-rules" class="btn" type="button" onclick={retryRefresh} disabled={mutating}>Refresh custom rules</button>{/if}

<section class="rule-limits card">
  <strong>Interpretation boundary</strong>
  <p>Custom contributions appear beside the stored built-in score and never rewrite it. Missing evidence does not satisfy a condition, and imported rules cannot run JavaScript.</p>
</section>

<section class="pattern-packs card" aria-labelledby="pattern-packs-title">
  <header><div><p class="eyebrow">Reviewed static patterns</p><h2 id="pattern-packs-title">Page-pattern packs</h2><p>Install fixed, inspectable rules that use only evidence already retained in cases.</p></div><label class="btn file-btn">Import validated pack<input type="file" accept="application/json,.json" onchange={importPackFile} disabled={mutating || refreshRequired}></label></header>
  <div class="pack-grid">
    {#each REVIEWED_STATIC_PAGE_PATTERN_PACKS as pack}
      <article>
        <div><strong>{pack.label}</strong><span>v{STATIC_PAGE_PATTERN_PACK_VERSION} · {pack.relationship === 'brand_relative' ? 'brand-relative' : 'generic'} · review required · {pack.rules.length} rule{pack.rules.length === 1 ? '' : 's'}</span></div>
        <p>{pack.description}</p>
        <small>{pack.evidenceBoundary}</small>
        <button type="button" class="btn" onclick={() => void installPack(pack)} disabled={mutating || refreshRequired}>{packInstalled(pack) ? 'Restore reviewed pack' : 'Install reviewed pack'}</button>
      </article>
    {/each}
  </div>
</section>

{#if rules.length}
  <section class="rule-list" aria-label="Custom detection rules">
    {#each rules as rule (rule.id)}
      <article class={['rule card', { disabled: !rule.enabled }]}>
        <header><div><strong>{rule.name}</strong><small>{rule.match==='all'?'All':'Any'} of {rule.conditions.length} condition{rule.conditions.length===1?'':'s'} · {caseSourceState === 'ready' ? `${countMatches(rule.id)} current match${countMatches(rule.id)===1?'':'es'}` : 'current matches unavailable'}</small></div><div><button id={`rule-toggle-${rule.id}`} type="button" class="btn small" aria-pressed={rule.enabled} onclick={()=>toggle(rule)} disabled={mutating || refreshRequired}>{rule.enabled?'Enabled':'Disabled'}</button><button type="button" class="btn small danger" onclick={()=>remove(rule)} disabled={mutating || refreshRequired}>Delete</button></div></header>
        <ul>{#each rule.conditions as condition}<li>{conditionLabel(condition)}</li>{/each}</ul>
        <footer><span>Custom contribution <strong>+{rule.riskDelta}</strong></span>{#if rule.tag}<span>Suggested tag <strong>{rule.tag}</strong></span>{/if}</footer>
      </article>
    {/each}
  </section>
{:else}<section class="empty-state card"><InvestigationSketch scene="search" /><h2>No custom rules yet</h2><p>Create a structured local rule to test existing case evidence without altering the built-in scoring model.</p></section>{/if}

<section class="test-results card">
  <header class="section-head"><div><p class="eyebrow">Current cases</p><h2>Rule test results</h2></div><span>{caseSourceState === 'ready' ? `${matchingEvaluations.length} of ${records.length} matched` : 'Unavailable'}</span></header>
  {#if caseSourceState !== 'ready'}
    <p class="source-unavailable">Saved cases {caseSourceState === 'loading' ? 'are still loading' : 'could not be read'}. Saved rules remain available, but no current match count or absence is inferred.</p>
  {:else if matchingEvaluations.length}
    <ul>{#each matchingEvaluations as result}<li><div><strong>{result.domain}</strong><small>{result.matchedRules.map((item)=>item.name).join(' · ')}</small>{#if result.suggestedTags.length}<small>Suggested: {result.suggestedTags.join(', ')}</small>{/if}</div><div class="scores"><span>Built-in {result.builtInRiskScore??'—'}</span><span>Custom +{result.customRiskDelta}</span><span>Context {result.contextualRiskScore??'—'}</span><button type="button" class="btn small" onclick={()=>openCase(result.caseId)}>Open case</button></div></li>{/each}</ul>
  {:else}<p>No enabled custom rule matches the latest evidence in the current case collection.</p>{/if}
</section>

<style>
  .import-review { display: grid; gap: 1rem; overflow-wrap: anywhere; }
  .rule-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: 1rem; border-block-start: 1px solid var(--border); padding-block-start: 1rem; }
  .rule-pair p, .rule-pair ul { margin-block: .4rem; }
  .rule-builder{display:grid;gap:16px;padding:18px}.rule>header{display:flex;justify-content:space-between;gap:14px;align-items:start}.rule-builder h2,.test-results h2{margin:0}.rule-builder header p:not(.eyebrow),.rule-limits p,.test-results>p{color:var(--muted);font-size:var(--text-xs);line-height:1.5}.test-results>.source-unavailable{padding:10px 12px;border:1px dotted var(--muted);border-radius:var(--radius-sm)}.rule>header>div:last-child{display:flex;flex-wrap:wrap;gap:8px}.rule-builder form{display:grid;gap:14px;container:rule-editor / inline-size}.rule-fields{display:grid;grid-template-columns:minmax(180px,1.7fr) repeat(3,minmax(150px,1fr));align-items:end;gap:10px}.condition-row label{display:grid;gap:5px;color:var(--muted);font:600 var(--text-2xs) var(--mono)}.rule-fields input,.condition-row input{min-height:var(--control-h)}fieldset{display:grid;gap:10px;margin:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm)}legend{padding:0 6px;color:var(--text);font:700 var(--text-xs) var(--mono)}.condition-row{display:grid;grid-template-columns:minmax(15rem,1.4fr) 1fr 1.2fr auto;gap:8px;align-items:end}.remove-condition{align-self:end}.create{justify-self:start}.draft-preview{display:grid;gap:5px;padding:11px 12px;border:1px solid color-mix(in srgb,var(--accent) 36%,var(--border));border-radius:var(--radius-sm);background:color-mix(in srgb,var(--accent) 4%,var(--panel-raised))}.draft-preview>div{display:flex;justify-content:space-between;gap:10px}.draft-preview strong{font:700 var(--text-xs) var(--mono)}.draft-preview span,.draft-preview p,.draft-preview small{margin:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.draft-preview .warning{color:var(--amber)}.message{color:var(--accent);font-size:var(--text-sm)}.rule-limits{margin:12px 0;padding:14px}.rule-limits strong{font-size:var(--text-sm)}.rule-limits p{margin:5px 0 0}.rule-list{display:grid;gap:10px}.rule{display:grid;gap:10px;padding:16px}.rule.disabled{border-style:dashed}.rule header>div:first-child{display:grid;gap:3px;min-width:0}.rule header strong{font:700 var(--text-md) var(--mono);overflow-wrap:anywhere}.rule header small,.rule li,.rule footer{color:var(--muted);font-size:var(--text-xs)}.rule ul{display:grid;gap:5px;margin:0;padding-left:18px}.rule footer{display:flex;flex-wrap:wrap;gap:16px;padding-top:9px;border-top:1px solid var(--border)}.rule footer strong{color:var(--text)}.test-results{display:grid;gap:12px;margin-top:12px;padding:16px}.test-results ul{display:grid;gap:8px;margin:0;padding:0;list-style:none}.test-results li{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:10px 11px;border:1px solid var(--border);border-radius:var(--radius-sm)}.test-results li>div:first-child{display:grid;gap:3px;min-width:0}.test-results li strong{font-size:var(--text-sm);overflow-wrap:anywhere}.test-results small{color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}.scores{display:flex;flex-wrap:wrap;justify-content:end;gap:7px;align-items:center}.scores span{color:var(--muted);font-size:var(--text-2xs);white-space:nowrap}
  .pattern-packs{display:grid;gap:12px;margin:12px 0;padding:16px}.pattern-packs>header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.pattern-packs h2{margin:0;font:700 var(--text-md) var(--font-heading)}.pattern-packs header p:not(.eyebrow){margin:5px 0 0;color:var(--muted);font-size:var(--text-xs)}.pack-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.pack-grid article{display:grid;gap:7px;min-width:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.pack-grid article>div{display:flex;justify-content:space-between;gap:8px}.pack-grid strong{font-size:var(--text-sm);overflow-wrap:anywhere}.pack-grid span,.pack-grid p,.pack-grid small{color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.pack-grid p{margin:0}.pack-grid button{justify-self:start;margin-top:auto}
  .field-description{grid-column:1/-1;color:var(--muted);font-size:var(--text-xs);overflow-wrap:anywhere}
  @container rule-editor (width < 49rem) {
    .rule-fields,.condition-row{grid-template-columns:repeat(2,minmax(0,1fr))}
    .remove-condition{width:100%}
  }
  @container rule-editor (width < 34rem) {
    .rule-fields,.condition-row{grid-template-columns:minmax(0,1fr)}
    .condition-row label{min-width:0}
    .field-description{grid-row:2}
  }
  @container rule-editor (width < 18rem) {
    fieldset{padding-inline:0;border-inline:0;border-radius:0}
    legend{padding-inline-start:0}
  }
  @media(max-width:850px){.pack-grid{grid-template-columns:1fr}}
  @media(max-width:600px){.rule>header,.test-results li,.pattern-packs>header{align-items:stretch;flex-direction:column}.rule>header>div:last-child button,.create,fieldset>.btn,.pattern-packs>header>.btn{width:100%}.scores{justify-content:start}.scores button{width:100%}.pack-grid button{width:100%}}
</style>
