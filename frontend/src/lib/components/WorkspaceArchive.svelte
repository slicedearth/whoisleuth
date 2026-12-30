<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { onMount, tick, untrack } from 'svelte';
  import BrowserWorkspaceIndicator from '#lib/components/BrowserWorkspaceIndicator.svelte';
  import BrowserStorageHealth from './BrowserStorageHealth.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import WorkspaceRecovery from './WorkspaceRecovery.svelte';
  import WorkspaceBackupComparison from './WorkspaceBackupComparison.svelte';
  import type { BackupCandidates, RecoveryChoice } from '#lib/analysis/workspace-backup-selection.ts';
  import WorkspaceBackupFileCheck from './WorkspaceBackupFileCheck.svelte';
  import WorkspaceCaseMergeReview from './WorkspaceCaseMergeReview.svelte';
  import WorkspaceRecordMergeReview from './WorkspaceRecordMergeReview.svelte';
  import { isWorkspaceRecordReviewSection } from '#lib/analysis/workspace-record-merge-review.ts';
  import WorkspaceStorageFootprint from './WorkspaceStorageFootprint.svelte';
  import WorkspaceFileBackup from './WorkspaceFileBackup.svelte';
  import { hasUnlockedBrowserWorkspace } from '#lib/browser-workspace-unlock.ts';
  import { currentBrowserWorkspaceId, DEFAULT_BROWSER_WORKSPACE } from '#lib/browser-workspace-context.ts';
  import { isLocalApplication } from '#lib/local-application-context.ts';
  import { readWorkspaceBackupFile, type WorkspaceBackupFile } from '#lib/analysis/saved-file-review.ts';
  import {
    MAX_WORKSPACE_ARCHIVE_BYTES,
    MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES,
    MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS,
    createEncryptedWorkspaceArchiveDownload,
    createWorkspaceArchiveDownload,
    decryptLocalWorkspaceArchive,
    inspectEncryptedWorkspaceArchive,
    isEncryptedWorkspaceArchive,
    prepareLocalWorkspaceArchive,
    WorkspaceCaseReviewChangedError,
    WorkspaceDecisionReviewChangedError,
    WorkspaceRecordReviewChangedError,
    WorkspaceSectionChangedError,
  } from '#lib/workspace-archive.ts';
  import type { WorkspaceImportSummary } from '#lib/workspace-archive.ts';
  import { restoreLegacyBrowserData } from '#lib/browser-local-data-service.ts';
  import type { RetainedFileReference } from '../../../../packages/evidence/retained-file.mts';

  type ArchiveReview = Awaited<ReturnType<typeof prepareLocalWorkspaceArchive>>;
  type WorkspacePreview = Awaited<ReturnType<ArchiveReview['preview']>>;
  type ReviewedCases = Awaited<ReturnType<ArchiveReview['reviewCases']>>['cases'];
  type ReviewedRecords = Awaited<ReturnType<ArchiveReview['reviewRecords']>>['records'];

  let { onimport, importOnly = false }:{onimport?:(message:string)=>void|Promise<void>;importOnly?:boolean}=$props();
  let archiveReview=$state.raw<ArchiveReview|null>(null);
  let encryptedSource=$state(false);
  let archiveFile=$state.raw<RetainedFileReference|null>(null);
  let preparedBackup=$state.raw<Awaited<ReturnType<typeof createWorkspaceArchiveDownload>>['archive'] | null>(null);
  let preview=$state.raw<WorkspacePreview|null>(null);
  let selectedIds=$state<string[]>([]);
  let message=$state('');
  let busy=$state(false);
  let comparing = $state(false);
  let candidates = $state.raw<{ side: 'A' | 'B'; choices: readonly RecoveryChoice[] } | null>(null);
  let showEncryptionForm=$state(false);
  let exportPassphrase=$state('');
  let confirmPassphrase=$state('');
  let encryptedImportValue=$state<unknown>(null);
  let importPassphrase=$state('');
  let importHeading=$state<HTMLHeadingElement>();
  let previewHeading=$state<HTMLHeadingElement>();
  let importStatus=$state<HTMLParagraphElement>();
  let defaultWorkspace=$state(true);
  let localApplication=$state(false);
  let preparedAt=$state<string|null>(null);
  let caseReview=$state.raw<ReviewedCases|null>(null);
  let caseReviewOpen=$state(false), caseReviewStale=$state(false), caseReviewError=$state('');
  let recordReview=$state.raw<ReviewedRecords|null>(null);
  let recordReviewOpen=$state(false), recordReviewStale=$state(false), recordReviewError=$state('');
  let decisionReviewStale = $state(false);
  const decisionNeedsRefresh = $derived(decisionReviewStale && selectedIds.includes('analystReviewState'));
  const recordSectionsSelected=$derived(selectedIds.some(isWorkspaceRecordReviewSection));
  onMount(() => { localApplication=isLocalApplication(); defaultWorkspace=!localApplication && currentBrowserWorkspaceId()===DEFAULT_BROWSER_WORKSPACE; });

  function selected(id:string){return selectedIds.includes(id);}
  function clearCaseReview(){
    caseReview=null;caseReviewOpen=false;caseReviewStale=false;caseReviewError='';
  }
  function clearRecordReview(){
    recordReview=null;recordReviewOpen=false;recordReviewStale=false;recordReviewError='';
  }
  async function previewSelection(review:ArchiveReview,ids:readonly string[]){
    preview=await review.preview(ids);
    selectedIds=preview.sections.filter((section)=>section.status==='ready'&&section.selected).map((section)=>section.id);
    if(!selectedIds.includes('cases'))clearCaseReview();
    if(!selectedIds.includes('analystReviewState'))decisionReviewStale=false;
    if(!recordSectionsSelected)clearRecordReview();
  }
  async function toggle(id:string,checked:boolean){
    const nextIds=checked?[...new Set([...selectedIds,id])]:selectedIds.filter((item)=>item!==id);
    selectedIds=nextIds;
    if(!nextIds.includes('cases'))clearCaseReview();
    if(!archiveReview)return;
    busy=true;
    try{
      await previewSelection(archiveReview,nextIds);
      if(isWorkspaceRecordReviewSection(id)&&(recordReview||recordReviewStale)){
        recordReview=null;recordReviewStale=true;
      }
    }catch(cause){message=cause instanceof Error?cause.message:'Could not update the workspace selection preview.';}
    finally{busy=false;}
  }

  // An opened review loads once. One opened while the file or a section is still being checked loads when that check ends.
  $effect(()=>{
    if(busy||!archiveReview)return;
    if(caseReviewOpen&&selected('cases')&&!caseReview&&!caseReviewStale&&!caseReviewError)untrack(()=>void reviewCaseChanges());
    else if(recordReviewOpen&&recordSectionsSelected&&!recordReview&&!recordReviewStale&&!recordReviewError)untrack(()=>void reviewRecordChanges());
  });

  async function reviewCaseChanges(){
    if(!archiveReview||busy||!selected('cases'))return;
    busy=true;caseReviewError='';
    try{
      const checked=await archiveReview.reviewCases(selectedIds);
      preview=checked.preview;
      selectedIds=preview.sections.filter(section=>section.status==='ready'&&section.selected).map(section=>section.id);
      if(caseReviewStale)message='Case change preview refreshed. Review the current differences before adding data.';
      caseReview=checked.cases;caseReviewStale=false;
    }catch(cause){
      if(caseReview){caseReview=null;caseReviewStale=true;}
      caseReviewError=cause instanceof Error?cause.message:'Could not check the proposed Case changes.';
    }
    finally{busy=false;}
  }

  async function reviewRecordChanges(){
    if(!archiveReview||busy||!recordSectionsSelected)return;
    busy=true;recordReviewError='';
    try{
      const checked=await archiveReview.reviewRecords(selectedIds);
      preview=checked.preview;
      selectedIds=preview.sections.filter(section=>section.status==='ready'&&section.selected).map(section=>section.id);
      if(!selectedIds.includes('cases'))clearCaseReview();
      if(recordReviewStale)message='Record change preview refreshed. Review the current differences before adding data.';
      recordReview=checked.records;recordReviewStale=false;
    }catch(cause){
      if(recordReview){recordReview=null;recordReviewStale=true;}
      recordReviewError=cause instanceof Error?cause.message:'Could not check the proposed record changes.';
    }
    finally{busy=false;}
  }

  function downloadFile(output:{content:string;mimeType:string;filename:string}){
    downloadLocalFile(new Blob([output.content],{type:output.mimeType}), output.filename);
  }
  function closeEncryptionForm(){
    showEncryptionForm=false;
    exportPassphrase='';
    confirmPassphrase='';
  }

  async function downloadUnencrypted(){
    busy=true;message='';
    try{
      const output=await createWorkspaceArchiveDownload();
      downloadFile(output);
      preparedBackup=output.archive;
      preparedAt=new Date().toISOString();
      message=`Prepared an unencrypted workspace backup with ${output.archive.manifest.sectionCount} verified data sections. Check the downloaded file.`;
    }catch(cause){message=cause instanceof Error?cause.message:'Could not create the workspace archive.';}
    finally{busy=false;}
  }

  async function downloadEncrypted(){
    busy=true;message='';
    try{
      if(exportPassphrase!==confirmPassphrase)throw new Error('The backup passphrases do not match.');
      const output=await createEncryptedWorkspaceArchiveDownload(exportPassphrase);
      downloadFile(output);
      preparedBackup=output.archive;
      closeEncryptionForm();
      preparedAt=new Date().toISOString();
      message=`Prepared an encrypted workspace backup with ${output.archive.manifest.sectionCount} verified data sections. Check the downloaded file and keep its passphrase separately.`;
    }catch(cause){message=cause instanceof Error?cause.message:'Could not encrypt the workspace archive.';}
    finally{
      exportPassphrase='';
      confirmPassphrase='';
      busy=false;
    }
  }

  async function previewArchive(value:unknown, selection?: BackupCandidates){
    const review=await prepareLocalWorkspaceArchive(value, selection);
    const result=await review.preview();
    archiveReview=review;preview=result;decisionReviewStale=false;
    selectedIds=result.sections.filter((section)=>section.status==='ready').map((section)=>section.id);
    message=`Reviewed ${result.sections.length} backup sections. Check existing matches and skipped records before merging.`;
  }

  async function focusReview() {
    await tick();
    if (!previewHeading) {
      importHeading?.focus();
      return;
    }
    previewHeading.focus({ preventScroll: true });
    previewHeading.scrollIntoView({ block: 'start' });
  }

  async function previewCandidates(selection: BackupCandidates, side: 'A' | 'B', choices: readonly RecoveryChoice[]) {
    if (busy || !comparing || archiveReview || encryptedImportValue) return;
    busy = true;
    comparing = false;
    message = '';
    archiveFile = null;
    encryptedSource = selection.encrypted;
    clearCaseReview();
    clearRecordReview();
    try {
      await previewArchive(selection.subset, selection);
      candidates = { side, choices };
    } catch {
      message = 'Could not prepare the selected records. Nothing was added. Compare the backups again.';
    } finally {
      busy = false;
      await focusReview();
    }
  }

  export async function reviewFile(file:Blob|WorkspaceBackupFile):Promise<void>{
    if(busy)throw new Error('Finish the current workspace operation before opening another file.');
    candidates = null;
    clearCaseReview();
    clearRecordReview();
    archiveReview=null;preview=null;selectedIds=[];encryptedImportValue=null;importPassphrase='';message='';encryptedSource=false;archiveFile=null;
    busy=true;
    try{
      const { value, reference } = file instanceof Blob ? await readWorkspaceBackupFile(file) : file;
      archiveFile=reference;
      if(isEncryptedWorkspaceArchive(value)){
        encryptedSource=true;
        const inspected=inspectEncryptedWorkspaceArchive(value);
        encryptedImportValue=value;
        message=`Encrypted backup selected (${inspected.ciphertextBytes.toLocaleString()} encrypted bytes). Enter its passphrase to review the contents locally.`;
      }else{
        if(reference.byteLength>MAX_WORKSPACE_ARCHIVE_BYTES)throw new Error(`Unencrypted workspace archive imports are limited to ${MAX_WORKSPACE_ARCHIVE_BYTES / 1024 / 1024} MiB.`);
        await previewArchive(value);
      }
      await tick();importHeading?.focus();
    }catch(cause){message=cause instanceof Error?cause.message:'Could not preview the workspace archive.';throw cause;}
    finally{busy=false;}
  }

  async function chooseFile(event:Event){
    const input=event.currentTarget as HTMLInputElement;const file=input.files?.[0];input.value='';
    if(file)await reviewFile(file).catch(()=>{});
  }

  async function unlockImport(){
    if(!encryptedImportValue)return;
    busy=true;message='';
    try{
      const value=await decryptLocalWorkspaceArchive(encryptedImportValue,importPassphrase);
      await previewArchive(value);
      encryptedImportValue=null;
      await focusReview();
    }catch(cause){message=cause instanceof Error?cause.message:'Could not decrypt the workspace archive.';}
    finally{importPassphrase='';busy=false;}
  }

  async function refreshDecisions() {
    if (!archiveReview || busy || !decisionNeedsRefresh) return;
    busy = true;
    try {
      await previewSelection(archiveReview, selectedIds);
      decisionReviewStale = false;
      message = 'Decision preview refreshed. Review the selected sections before adding data.';
    } catch {
      message = 'Could not refresh the decision preview. No data was added.';
    } finally {
      busy = false;
      await tick();
      importStatus?.focus();
    }
  }

  async function apply(){
    if(!archiveReview||busy||caseReviewStale||recordReviewStale||decisionNeedsRefresh)return;
    busy=true;message='';
    try{
      const result=await archiveReview.merge(selectedIds,caseReview,recordReview);
      const totals=result.results.reduce(
        (sum:Omit<WorkspaceImportSummary,'id'>,item)=>({
          added:sum.added+item.added,
          updated:sum.updated+item.updated,
          skipped:sum.skipped+item.skipped,
          campaignDomainsOmitted:sum.campaignDomainsOmitted+item.campaignDomainsOmitted,
          rulesKept:sum.rulesKept+item.rulesKept,
          pruned:sum.pruned+item.pruned,
          brandProfileReferencesOmitted:sum.brandProfileReferencesOmitted+item.brandProfileReferencesOmitted,
          authoredHistoryOmitted:sum.authoredHistoryOmitted+item.authoredHistoryOmitted,
          evidenceHistoryOmitted:sum.evidenceHistoryOmitted+item.evidenceHistoryOmitted,
        }),
        {added:0,updated:0,skipped:0,pruned:0,campaignDomainsOmitted:0,rulesKept:0,brandProfileReferencesOmitted:0,authoredHistoryOmitted:0,evidenceHistoryOmitted:0},
      );
      const pruning=result.results.filter(item=>item.pruned).map(item=>`${item.pruned} ${item.id==='relationshipObservations'?'relationship group':'evidence snapshot'}${item.pruned===1?'':'s'} pruned to fit`).join(', ');
      const resultMessage = [
        `Added backup data from ${result.results.length} sections: ${totals.added} new, ${totals.updated} existing matches, ${totals.skipped} skipped`,
        totals.campaignDomainsOmitted ? `campaign domains omitted: ${totals.campaignDomainsOmitted}` : '',
        totals.rulesKept ? `conflicting local rules kept: ${totals.rulesKept}` : '',
        totals.brandProfileReferencesOmitted
          ? `${totals.brandProfileReferencesOmitted} Brand Profile reference${totals.brandProfileReferencesOmitted === 1 ? '' : 's'} omitted beyond the retained bounds` : '',
        totals.authoredHistoryOmitted
          ? `${totals.authoredHistoryOmitted} malformed, duplicate or over-limit authored-history record${totals.authoredHistoryOmitted === 1 ? '' : 's'} omitted` : '',
        totals.evidenceHistoryOmitted
          ? `${totals.evidenceHistoryOmitted} imported evidence snapshot${totals.evidenceHistoryOmitted === 1 ? '' : 's'} omitted to preserve local history` : '',
        pruning,
      ].filter(Boolean).join(', ') + '.';
      archiveReview=null;preview=null;selectedIds=[];archiveFile=null;candidates=null;
      clearCaseReview();
      clearRecordReview();
      message=resultMessage;
      try {
        await onimport?.(resultMessage);
      } catch {
        message=`${resultMessage} The Dashboard summary could not be refreshed; reload it to reread the saved workspace.`;
      }
    }catch(cause){
      if(cause instanceof WorkspaceCaseReviewChangedError){caseReview=null;caseReviewStale=true;caseReviewOpen=true;}
      if(cause instanceof WorkspaceRecordReviewChangedError){recordReview=null;recordReviewStale=true;recordReviewOpen=true;}
      if(cause instanceof WorkspaceDecisionReviewChangedError)decisionReviewStale=true;
      message=cause instanceof Error?cause.message:'Workspace archive import failed.';
      // Show which section stopped being ready, and why, before another choice.
      if(cause instanceof WorkspaceSectionChangedError&&archiveReview)await previewSelection(archiveReview,selectedIds).catch(()=>{});
    }
    finally{busy=false;await tick();importStatus?.focus();}
  }

  async function prepareRollbackCopy(){
    busy=true;message='';
    try{
      const result=await restoreLegacyBrowserData();
      message=`Updated the legacy rollback copy for ${result.collectionCount} browser-local collections (${result.serializedBytes.toLocaleString()} bytes).`;
    }catch(cause){message=cause instanceof Error?cause.message:'Could not update the legacy rollback copy.';}
    finally{busy=false;}
  }
</script>

<section class="workspace-archive card" aria-labelledby="workspace-archive-title">
  <header class="section-head">
    <div>
      <p class="eyebrow">{importOnly ? 'Bring existing work' : 'Manage saved data'}</p>
      <h2 id="workspace-archive-title" bind:this={importHeading} tabindex="-1">{importOnly ? 'Import a workspace' : 'Back up or move saved work'}</h2>
      <p>{importOnly ? 'Review a supported workspace backup before adding its selected records to this workspace.' : 'Download supported work from this workspace, or review a previous backup before adding it here.'}</p>
    </div>
    <div class="top-actions toolbar">
      {#if !importOnly}<button class="primary" type="button" onclick={()=>{if(showEncryptionForm)closeEncryptionForm();else showEncryptionForm=true;}} aria-expanded={showEncryptionForm} aria-controls={showEncryptionForm?'workspace-encryption-form':undefined} disabled={busy}>Download encrypted backup</button>{/if}
      {#if !showEncryptionForm && !preview && !encryptedImportValue}
        <button type="button" class="btn" aria-expanded={comparing} disabled={busy} onclick={() => comparing = !comparing}>
          {comparing ? 'Close comparison' : 'Compare two backups'}
        </button>
      {/if}
      <label class={['btn file-btn', { disabled: busy }]}>Review backup file<input type="file" accept="application/json,.json" onchange={chooseFile} disabled={busy}></label>
    </div>
  </header>
  {#if comparing && !showEncryptionForm && !preview && !encryptedImportValue && !busy}<WorkspaceBackupComparison onpreview={previewCandidates} />{/if}
  <BrowserWorkspaceIndicator destination />
  {#if !importOnly && !localApplication}<BrowserStorageHealth {preparedAt} />{/if}
  {#if !importOnly && localApplication}<WorkspaceStorageFootprint />{/if}
  {#if localApplication && preparedAt}<p>Backup prepared during this visit: {formatEvidenceDate(preparedAt)}. Check the downloaded file; a prepared download is not a verified restore.</p>{/if}
  {#if preparedBackup}{#key preparedBackup}<WorkspaceFileBackup archive={preparedBackup} />{/key}{/if}

  {#if showEncryptionForm}
    <form id="workspace-encryption-form" class="encryption-form" onsubmit={(event)=>{event.preventDefault();void downloadEncrypted();}}>
      <div>
        <p class="eyebrow">Protect the downloaded file</p>
        <h3>Set a backup passphrase</h3>
        <p>Encryption happens in this browser. The passphrase is not stored or sent anywhere, and WHOISleuth cannot recover it.</p>
      </div>
      <label class="field">Passphrase
        <input type="password" autocomplete="new-password" minlength={MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES} bind:value={exportPassphrase} disabled={busy} required>
        <small>Use at least {MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} characters and keep it separately from the file.</small>
      </label>
      <label class="field">Confirm passphrase
        <input type="password" autocomplete="new-password" minlength={MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES} bind:value={confirmPassphrase} disabled={busy} required>
      </label>
      <div class="encryption-actions">
        <button class="primary" type="submit" disabled={busy||!exportPassphrase||!confirmPassphrase}>Encrypt and download</button>
        <button class="btn" type="button" onclick={closeEncryptionForm} disabled={busy}>Cancel</button>
      </div>
    </form>
  {/if}

  {#if encryptedImportValue}
    <form class="encryption-form import-unlock" onsubmit={(event)=>{event.preventDefault();void unlockImport();}}>
      <div>
        <p class="eyebrow">Encrypted backup</p>
        <h3>Unlock locally to review</h3>
        <p>Unlock the backup in memory to review it. Selected records are saved only when you choose Add selected data.</p>
      </div>
      <label class="field">Backup passphrase
        <input type="password" autocomplete="off" minlength={MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES} bind:value={importPassphrase} disabled={busy} required>
      </label>
      <div class="encryption-actions">
        <button class="primary" type="submit" disabled={busy||!importPassphrase}>Unlock and review</button>
        <button class="btn" type="button" onclick={()=>{encryptedImportValue=null;importPassphrase='';archiveFile=null;encryptedSource=false;message='Encrypted backup review cancelled.';}} disabled={busy}>Cancel</button>
      </div>
    </form>
  {/if}

  <p class="privacy-note">Backups can include Case notes and other analyst records. Encryption protects the downloaded file, not an open Console. Unfinished Case forms, sessions, passwords, API credentials, hosted-monitor keys, raw upstream payloads and tab state are never included.</p>
  {#if !localApplication}<p class="privacy-note">Evidence-first Cases are backed up separately. In Cases, download each evidence Case metadata report and separately keep its private original PNG.</p>{/if}
  {#if !importOnly}<details class="archive-details">
    <summary>How workspace backups work</summary>
    <p>Each backup has a versioned manifest and a SHA-256 checksum for every section, and its format, size, versions and integrity are checked before the merge preview appears. Existing work merges by each data type's usual rules, and nothing missing from the backup is deleted.</p>
    <p>Encrypted backups use PBKDF2-HMAC-SHA-256 and AES-256-GCM in the browser. A forgotten passphrase cannot be recovered.</p>
    <button class="btn unencrypted-download" type="button" onclick={downloadUnencrypted} disabled={busy}>Download unencrypted backup</button>
    {#if defaultWorkspace}
      <p>The local-storage copies from before the IndexedDB migration are kept until you update them. Updating overwrites them with the current data in the current formats. This is not a backup or a downgrade, so first check that the older build can read those formats. It fails if the workspace no longer fits in local storage.</p>
      <button class="btn rollback-copy" type="button" onclick={prepareRollbackCopy} disabled={busy}>Update legacy rollback copy</button>
    {:else if localApplication}<p>This filesystem workspace has no browser-storage rollback copy. Download a portable backup for recovery.</p>
    {:else}<p>Named workspaces have no historical local-storage copy. Download a portable backup for recovery; the default workspace is unchanged.</p>{/if}
  </details>{/if}

  {#if preview}
    <div class="preview" role="group" aria-labelledby="workspace-archive-preview-title">
      <header>
        <div><p class="eyebrow">Backup review</p><h3 id="workspace-archive-preview-title" bind:this={previewHeading} tabindex="-1">Choose saved data to add</h3></div>
        <span>{candidates ? `Backup ${candidates.side} · ${encryptedSource ? 'Encrypted source' : 'Plain text source'}` : `${preview.bytes.toLocaleString()} bytes`} · {preview.generatedAt?formatEvidenceDate(preview.generatedAt):'Unknown creation time'}</span>
      </header>
      {#if candidates}
        <p>Reviewing {candidates.choices.length} selected {candidates.choices.length === 1 ? 'record' : 'records'} from backup {candidates.side}. Only checked sections below can be added. Other records, settings and original files are excluded. Cancel and compare again to change the source or records.</p>
      {/if}
      <p>Existing matches use each data type's established merge rules. Records absent from the backup are retained, and nothing is written until you choose Add selected data.</p>
      <ul aria-label="Backup sections to import">
        {#each preview.sections as section}
          <li class={{ unsupported: section.status==='unsupported', blocked: section.status==='blocked' }}>
            <label>
              <input type="checkbox" checked={selected(section.id)} disabled={section.status!=='ready'||busy} onchange={(event)=>void toggle(section.id,(event.currentTarget as HTMLInputElement).checked)}>
              <span><strong>{section.label}</strong><small>{section.recordCount} {candidates ? 'in selection' : 'in archive'} · {section.added} new · {section.updated} existing match{section.updated===1?'':'es'} · {section.skipped} skipped{section.brandProfileReferencesOmitted?` · ${section.brandProfileReferencesOmitted} Brand Profile reference${section.brandProfileReferencesOmitted===1?'':'s'} will be omitted`:''}{section.authoredHistoryOmitted?` · ${section.authoredHistoryOmitted} malformed, duplicate or over-limit authored-history record${section.authoredHistoryOmitted===1?'':'s'} will be omitted`:''}{section.evidenceHistoryOmitted?` · ${section.evidenceHistoryOmitted} imported evidence snapshot${section.evidenceHistoryOmitted===1?'':'s'} will be omitted to preserve local history`:''}{section.pruned?` · ${section.pruned} ${section.id==='relationshipObservations'?'relationship group':'evidence snapshot'}${section.pruned===1?'':'s'} will be pruned`:''}</small>
                {#if section.id === 'analystReviewState' && preview.decisionChanges.length}
                  {#each preview.decisionChanges as row}
                    <small><code>{row.key}</code> · {row.state} · Saved disposition: {row.before} → {row.after}</small>
                  {/each}
                {:else if candidates}<small>From {candidates.side}: {candidates.choices.filter(choice => choice.section === section.id).map(choice => choice.key).join(', ')}</small>{/if}
                {#if section.actionsOmitted || section.branchesOmitted}<small>Of the omitted history, response actions: {section.actionsOmitted}; investigation branches: {section.branchesOmitted}. Saved records take priority.</small>{/if}
                {#if section.campaignDomainsOmitted}<small>Campaign domains that won’t fit: {section.campaignDomainsOmitted}. Saved members take priority.</small>{/if}
                {#if section.rulesKept}<small>Conflicting local rules kept: {section.rulesKept}. To review replacements, import a rules file under Custom rules.</small>{/if}
              </span>
            </label>
            <span class="state">{section.status==='ready'?'Ready':section.status==='unsupported'?'Unsupported':'Blocked'}</span>
            {#if section.reason}<p>{section.reason}</p>{/if}
          </li>
        {/each}
      </ul>
      {#if selected('cases')}
        <details class="archive-details" bind:open={caseReviewOpen}>
          <summary>Review exact Case changes</summary>
          {#if caseReviewOpen}<section class="case-merge-review" aria-label="Proposed Case changes">
            <p>Compare a saved Case with the result of applying the backup's merge rules. No data or original files are written by this review.</p>
            {#if caseReviewError}<p role="alert">{caseReviewError}</p>{/if}
            {#if caseReview}{#key caseReview}<WorkspaceCaseMergeReview review={caseReview} disabled={busy} />{/key}{/if}
            <button class="btn" type="button" disabled={busy} onclick={()=>void reviewCaseChanges()}>Refresh Case change preview</button>
          </section>{/if}
        </details>
      {/if}
      {#if recordSectionsSelected}
        <details class="archive-details" bind:open={recordReviewOpen}>
          <summary>Review exact Brand Profile and Watchlist changes</summary>
          {#if recordReviewOpen}<section class="case-merge-review" aria-label="Proposed Brand Profile and Watchlist changes">
            <p>See what the selected sections would save. Active Watchlist membership is separate from retained observations. No records are written by this review.</p>
            {#if recordReviewError}<p role="alert">{recordReviewError}</p>{/if}
            {#if recordReview}{#key recordReview}<WorkspaceRecordMergeReview review={recordReview} disabled={busy} />{/key}{/if}
            <button class="btn" type="button" disabled={busy} onclick={()=>void reviewRecordChanges()}>Refresh record change preview</button>
          </section>{/if}
        </details>
      {/if}
      {#if caseReviewStale}<p role="status">Saved Cases changed. Refresh the Case change preview before adding the selected data.</p>{/if}
      {#if recordReviewStale}<p role="status">The saved records or selection changed. Refresh the Brand Profile and Watchlist change preview before adding the selected data.</p>{/if}
      {#if decisionNeedsRefresh}
        <p>The decision preview is out of date. Refresh it or deselect the analyst decisions to continue.</p>
        <button class="btn" type="button" disabled={busy} onclick={refreshDecisions}>Refresh decision preview</button>
      {/if}
      <div class="preview-actions">
        <button class="primary" type="button" onclick={apply} disabled={busy||caseReviewStale||recordReviewStale||decisionNeedsRefresh||!selectedIds.length}>Add selected data</button>
        <button class="btn" type="button" onclick={()=>{archiveReview=null;preview=null;selectedIds=[];archiveFile=null;candidates=null;clearCaseReview();clearRecordReview();message='Preview cancelled.';}} disabled={busy}>Cancel</button>
      </div>
      {#if archiveReview && (!candidates || selected('cases'))}{#key archiveReview}<WorkspaceBackupFileCheck readArchive={archiveReview.read} disabled={busy} />{/key}{/if}
      {#if localApplication && !candidates}
        <details class="archive-details"><summary>Rehearse filesystem recovery</summary><p>Start a separate local application with a new empty folder and <code>--init --offline</code>. Review and import this backup there, then restore its original files or evidence package. Compare the restored records and file verification results before relying on the backup. Keep the original folder unchanged.</p><a class="reference-link" href="/cli#local-application">Local recovery instructions <IntelligenceIcon name="arrow-right" size={16} /></a></details>
      {:else if archiveReview && archiveFile}{#key archiveReview}<WorkspaceRecovery readArchive={archiveReview.read} {archiveFile} archiveSchema={preview.schema} archiveVersion={preview.sourceVersion} {encryptedSource} requireEncryption={encryptedSource || hasUnlockedBrowserWorkspace()} onbusy={value => { busy = value; }} />{/key}{/if}
    </div>
  {/if}

  {#if message}<p bind:this={importStatus} class="status" role="status" aria-live="polite" tabindex="-1">{message}</p>{/if}
</section>

<style>
  .preview h3 { scroll-margin-block-start: calc(var(--console-toolbar-height, 64px) + 2.5rem); }
  .case-merge-review{display:grid;min-width:0;gap:.55rem}.case-merge-review button{justify-self:start;max-width:100%;white-space:normal}
  .workspace-archive{margin-top:34px;padding:21px}.section-head{align-items:flex-start}.section-head h2,.preview h3,.encryption-form h3{margin:3px 0 0;font:700 1.15rem var(--font-heading)}.section-head>div>p:not(.eyebrow),.privacy-note,.archive-details,.preview>p,.preview li p,.encryption-form>div>p:not(.eyebrow){color:var(--muted);font-size:var(--text-xs);line-height:1.55}.section-head>div>p:not(.eyebrow){max-width:720px;margin:7px 0 0}.privacy-note{margin:14px 0 0;padding:11px 12px;border-left:2px solid var(--amber);background:color-mix(in srgb,var(--amber) 7%,transparent)}.encryption-form{display:grid;grid-template-columns:minmax(220px,1.3fr) repeat(2,minmax(180px,1fr));gap:12px;align-items:end;margin-top:16px;padding:16px;border:1px solid color-mix(in srgb,var(--accent) 35%,var(--border));border-radius:var(--radius-sm);background:color-mix(in srgb,var(--accent) 4%,var(--panel-raised))}.encryption-form>div>p:not(.eyebrow){max-width:500px;margin:6px 0 0}.encryption-actions{display:flex;grid-column:2/-1;justify-content:flex-end;gap:8px;align-items:center}.import-unlock{grid-template-columns:minmax(260px,1fr) minmax(220px,1fr) auto}.import-unlock .encryption-actions{grid-column:auto}.archive-details{margin-top:12px}.archive-details summary{cursor:pointer;color:var(--text);font:700 var(--text-xs) var(--font-heading)}.archive-details p{max-width:880px;margin:8px 0 0}.unencrypted-download,.rollback-copy{margin-top:4px}.file-btn.disabled{opacity:.55;pointer-events:none}.preview{margin-top:18px;padding-top:18px;border-top:1px solid var(--border)}.preview>header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.preview>header>span{color:var(--muted);font-size:var(--text-2xs);text-align:right}.preview>p{margin:9px 0 12px}.preview ul{display:grid;gap:7px;margin:0;padding:0;list-style:none}.preview li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 12px;align-items:center;padding:11px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.preview li.unsupported{border-style:dotted}.preview li.blocked{border-color:color-mix(in srgb,var(--danger) 42%,var(--border))}.preview li label{display:flex;min-width:0;gap:10px;align-items:flex-start}.preview li label>span{display:grid;min-width:0;gap:3px}.preview li strong{overflow-wrap:anywhere;font:700 var(--text-xs) var(--mono)}.preview li small{color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}.preview li .state{color:var(--accent2);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}.preview li.unsupported .state{color:var(--muted)}.preview li.blocked .state{color:var(--danger)}.preview li p{grid-column:1/-1;margin:0 0 0 26px}.preview-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:13px}.status{margin:13px 0 0;color:var(--muted);font-size:var(--text-xs)}
  @media(max-width:980px){.encryption-form,.import-unlock{grid-template-columns:1fr 1fr}.encryption-form>div,.encryption-actions{grid-column:1/-1}}
  @media(max-width:700px){.workspace-archive{padding:16px}.section-head,.preview>header{align-items:stretch;flex-direction:column}.top-actions,.top-actions .btn,.top-actions .primary,.preview-actions,.preview-actions button{width:100%}.top-actions,.encryption-form,.import-unlock,.preview-actions{display:grid;grid-template-columns:minmax(0,1fr)}.encryption-form>div,.encryption-actions{grid-column:auto}.encryption-actions{display:grid}.encryption-actions button{width:100%}.preview>header>span{text-align:left}.preview li{grid-template-columns:minmax(0,1fr)}.preview li .state{margin-left:26px}}
</style>
