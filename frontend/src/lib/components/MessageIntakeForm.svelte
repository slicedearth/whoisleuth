<script lang="ts">
  import type { PageMap } from '#lib/analysis/pdf-placements.ts';
  import AccessAfterReset from './AccessAfterReset.svelte';
  import PdfPlacementReview from './PdfPlacementReview.svelte';
  import ForwardedMessageReview from './ForwardedMessageReview.svelte';
  import { onDestroy, tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { MAX_MESSAGE_INTAKE_BYTES, MESSAGE_INTAKE_KINDS, MESSAGE_INTAKE_INPUTS, type MessageIntakeKind, type MessageIntakeResult } from '../../../../packages/contracts/message-intake.mts';
  import { runMessageIntakeWorker } from '#lib/message-intake-worker.ts';
  import type { HarRedirectProjection } from '../../../../packages/investigation/har-redirect-declarations.mts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import Pagination from './Pagination.svelte';
  import LocalFileInput from './LocalFileInput.svelte';
  import CopyButton from './CopyButton.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import { defangedIndicator } from '#lib/analysis/evidence-copy.ts';
  import MailAuthenticationReview from './MailAuthenticationReview.svelte';
  import DkimVerification from './DkimVerification.svelte';
  import ArcHeaderStructure from './ArcHeaderStructure.svelte';
  import AuthorisationLinkFacts from './AuthorisationLinkFacts.svelte';
  import SelectedInputEvidence from './SelectedInputEvidence.svelte';
  import IdentityEventEvidence from './IdentityEventEvidence.svelte';
  import LinkIdentityComparison from './LinkIdentityComparison.svelte';
  import IntakeContextEvidence from './IntakeContextEvidence.svelte';
  import BrandCustomerActionReview from './BrandCustomerActionReview.svelte';
  import SignInReferenceComparison from './SignInReferenceComparison.svelte';
  import MessageCaseSightings from './MessageCaseSightings.svelte';
  import { locateIntakePhoneOccurrences, withIntakeDistributionContext } from '../../../../packages/investigation/intake-context.mts';
  import { normalizeIdentityApplicationId } from '../../../../packages/investigation/identity-event-intake.mts';

  let { onselect, onsave, reviewContent, intakeOpen, disabled = false, headingLevel = 3 }: {
    onselect: (target: string) => void | Promise<void>;
    onsave?: (result: MessageIntakeResult, original: File, retainOriginal: boolean) => Promise<boolean>;
    reviewContent?: Snippet<[MessageIntakeResult]>;
    intakeOpen: boolean;
    disabled?: boolean;
    headingLevel?: 2 | 3;
  } = $props();
  let kind = $state<MessageIntakeKind>('text'), pasted = $state('');
  let file = $state.raw<File | null>(null), reviewedFile = $state.raw<File | null>(null);
  let result = $state.raw<MessageIntakeResult | null>(null);
  // A HAR's declared redirect destinations: shown here only, never in the result passed to a Case or the download.
  let pageMap = $state.raw<PageMap | null>(null);
  let harRedirects = $state.raw<HarRedirectProjection | null>(null);
  let busy = $state(false), saving = $state(false), error = $state(''), message = $state(''), retainOriginal = $state(false), page = $state(1);
  let heading = $state<HTMLElement>();
  let contextPending = $state(false);
  let forwardedOpen = $state(false);
  const identityReviewGroup = $props.id();
  let identityLink = $state<string | null>(null);
  $effect(() => { if (!intakeOpen) identityLink = null; });
  let excerpts = $state.raw<Awaited<ReturnType<typeof locateIntakePhoneOccurrences>> | null>(null);
  let locating = $state(false), excerptError = $state('');
  let excerptRevision = 0;
  const subheadingTag = $derived(headingLevel === 2 ? 'h3' : 'h4');
  let controller: AbortController | null = null;
  const PAGE_SIZE = 10;
  const links = $derived(result?.report.links.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) ?? []);
  const linksById = $derived(new Map(result?.report.links.map(link => [link.id, link])));
  function clearExcerpts() { excerptRevision++; excerpts = null; locating = false; excerptError = ''; }
  function clearReview() { controller?.abort(); controller = null; busy = false; result = null; harRedirects = null; pageMap = null; reviewedFile = null; error = ''; message = ''; retainOriginal = false; page = 1; contextPending = false; identityLink = null; clearExcerpts(); }
  function closeIdentityReview(linkId: string) {
    identityLink = null;
    document.getElementById(`${identityReviewGroup}-${linkId}`)?.focus();
  }
  function changeKind() { clearReview(); file = null; forwardedOpen = false; }
  onDestroy(() => { controller?.abort(); excerptRevision++; });
  async function locate() {
    if (!result || !reviewedFile || locating || contextPending) return;
    const source = reviewedFile, report = result.report, revision = ++excerptRevision;
    locating = true; excerptError = '';
    let bytes: Uint8Array | undefined;
    try {
      bytes = new Uint8Array(await source.arrayBuffer());
      const found = await locateIntakePhoneOccurrences(bytes, report);
      if (revision === excerptRevision) excerpts = found;
    } catch (cause) {
      if (revision === excerptRevision) excerptError = cause instanceof Error ? cause.message : 'The selected occurrence could not be located.';
    } finally { bytes?.fill(0); if (revision === excerptRevision) locating = false; }
  }
  function downloadReview() {
    if (!result || contextPending || disabled || saving) return;
    downloadLocalFile(new Blob([JSON.stringify(result.report, null, 2)], { type: 'application/json' }), 'message-review.json');
  }
  async function review() {
    if (busy || saving || disabled) return;
    clearReview();
    const selected = file ?? (kind === 'text' && pasted.trim() ? new File([pasted], 'selected-text.txt', { type: 'text/plain' }) : null);
    if (!selected || selected.size > MAX_MESSAGE_INTAKE_BYTES) { error = 'Choose an input file or paste text, up to 16 MiB.'; return; }
    const current = new AbortController(); controller = current; busy = true;
    try {
      const reviewed = await runMessageIntakeWorker({ kind, file: selected, reviewedAt: new Date().toISOString() }, current.signal);
      if (current.signal.aborted) return;
      const { harRedirects: redirects, pageMap: layout, ...reviewedResult } = reviewed;
      pageMap = layout ?? null; result = reviewedResult; harRedirects = redirects ?? null; reviewedFile = selected;
      message = 'Local review ready. Nothing was opened or saved.';
      await tick(); if (!current.signal.aborted) heading?.focus();
    } catch (cause) { if (!current.signal.aborted) error = cause instanceof Error ? cause.message : 'The selected input could not be reviewed.'; }
    finally { if (controller === current) { controller = null; busy = false; } }
  }
  async function save() {
    if (!onsave || !result || !reviewedFile || saving || disabled || contextPending) return;
    saving = true;
    try { if (await onsave(result, reviewedFile, retainOriginal)) message = `Saved the review${retainOriginal ? ' and private original' : ''} in this Case.`; }
    catch (cause) { error = cause instanceof Error ? cause.message : 'The review could not be saved.'; }
    finally { saving = false; }
  }
</script>

<div class="body">
    <p>Review a supplied message or file locally, including links and phone candidates. A domain is not required, and nothing in the input is opened.</p>
    <fieldset disabled={busy || saving || disabled}>
      <legend class="sr-only">Selected input</legend>
      <label>Input type<select bind:value={kind} onchange={changeKind}>{#each MESSAGE_INTAKE_KINDS as value}<option value={value}>{MESSAGE_INTAKE_INPUTS[value].label}</option>{/each}</select></label>
      {#if kind === 'text'}<label>Text to review<textarea bind:value={pasted} oninput={() => { clearReview(); file = null; }} rows="4" maxlength={MAX_MESSAGE_INTAKE_BYTES} spellcheck="false" placeholder="Paste the message or suspicious link"></textarea></label>{/if}
      <LocalFileInput label={kind === 'text' ? 'Or select a text file' : 'Select a file'} bind:file maximumBytes={MAX_MESSAGE_INTAKE_BYTES} disabled={busy || saving || disabled}
        accept={MESSAGE_INTAKE_INPUTS[kind].accept} onselect={clearReview} />
      <button type="button" class="btn" onclick={() => void review()}>Review locally</button>
    </fieldset>
    {#if kind === 'identity' && intakeOpen && !disabled}
      <details>
        <summary>What access remains after a password reset?</summary>
        <AccessAfterReset />
      </details>
    {/if}
    {#if kind === 'email'}
      <details bind:open={forwardedOpen}>
        <summary>Compare forwarded email files</summary>
        {#if forwardedOpen}<ForwardedMessageReview disabled={disabled || busy || saving} onreview={(selected) => { file = selected; void review(); }} />{/if}
      </details>
    {/if}
    {#if busy}<div class="actions"><span role="status">Reviewing selected input…</span><button type="button" class="btn" onclick={() => { clearReview(); message = 'Review cancelled. Nothing was saved.'; }}>Cancel review</button></div>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if result}
      {const report = $derived(result.report)}
      {const phoneCount = $derived(result.phoneReview?.candidates.length ?? 0)}
      {const selectedCount = $derived(report.schemaVersion === 2 ? (report.selectedEvidence?.phones.reduce((total, group) => total + group.occurrences.length, 0) ?? 0) : 0)}
      {const phoneOnly = $derived(!report.links.length && phoneCount > 0)}
      {@render reviewContent?.(result)}
      <svelte:element this={headingLevel === 2 ? 'h2' : 'h3'} class="heading" bind:this={heading} tabindex="-1">{report.identityEventReview ? 'Identity event review' : phoneOnly ? 'Review contact evidence' : 'Extracted destinations'}</svelte:element>
      {#if phoneOnly}
        <p>{selectedCount ? `${selectedCount} selected phone occurrence${selectedCount === 1 ? '' : 's'}` : `${phoneCount} phone candidate${phoneCount === 1 ? '' : 's'} to review`} · no web link extracted.</p>
        <p>Select the contact evidence below. Keep a standalone review or attach it to a relevant Case; there is no need to choose a domain.</p>
        {#if selectedCount}<button type="button" class="btn" disabled={contextPending || disabled || saving} onclick={downloadReview}>Download review</button>{/if}
      {:else}
        <p>Links: {report.links.length} · Reviewed {kind === 'qr' ? 'QR symbols' : 'parts'}: {report.coverage.reviewedParts}{report.coverage.state === 'partial' ? ' · Partial analysis' : ''}</p>
        {#if !report.links.length && !report.identityEventReview}<p>{kind === 'qr' ? 'No HTTP(S) destination was decoded. This does not establish that the image has no QR code.' : 'No supported HTTP(S) destination was extracted.'}</p>{/if}
      {/if}
      {#if report.coverage.unreviewedAttachments || report.coverage.boundsReached.length || report.coverage.rejectedLinks}
        <p class="notice">Unreviewed attachments: {report.coverage.unreviewedAttachments} · Unsupported links: {report.coverage.rejectedLinks}{report.coverage.boundsReached.length ? ` · ${report.coverage.boundsReached.join('; ')}` : ''}</p>
      {/if}
      <ol class="links" start={(page - 1) * PAGE_SIZE + 1}>
        {#each links as link (link.id)}
          {const parent = $derived(link.parentId ? linksById.get(link.parentId) : undefined)}
          {const linkClientId = $derived(link.authorisation?.kind === 'authorisation_parameters'
            ? normalizeIdentityApplicationId(link.authorisation.clientId, 'entra') : null)}
          <li>
            {#if parent}
              <dl class="link-path" aria-label="Supplied link and encoded destination">
                {#if parent.displayedHostname}<div><dt>Displayed hostname</dt><dd><code>{parent.displayedHostname}</code></dd></div>{/if}
                <div><dt>Supplied link origin</dt><dd><code>{parent.origin}</code></dd></div>
                <div><dt>Encoded destination · not visited</dt><dd><strong>{link.origin}</strong></dd></div>
              </dl>
            {:else}
              <strong>{link.origin}</strong>
              {#if link.displayedHostname}<p>Displayed: <code>{link.displayedHostname}</code>{link.displayedDestination === 'different_host' ? ' — different from the link destination' : ''}</p>{/if}
            {/if}
            <p class="meta">{parent ? 'URL value supplied inside a link' : link.source.replaceAll('_', ' ')}{link.location ? ` · ${link.location.partId}${link.location.page ? ` · page ${link.location.page}` : ''}` : ''}</p>
            {#if link.authorisation}
              <div class="auth"><svelte:element this={subheadingTag} class="subheading">{link.authorisation.kind === 'device_code_reference' ? 'Device-code page reference' : 'Authorisation request parameters'}</svelte:element>
                <AuthorisationLinkFacts review={link.authorisation} />
                {#if link.authorisation.kind === 'authorisation_parameters'}
                  {const target = $derived(result.targets.find(target => target.id === link.id))}
                  {#if target?.exactUrl}<details class="sign-in-compare"><summary>Compare with the expected sign-in application</summary>
                    <SignInReferenceComparison origin={link.origin} exactUrl={target.exactUrl} clientId={link.authorisation.clientId}
                      redirectOrigin={link.authorisation.redirectOrigin} duplicateParameters={link.authorisation.duplicateParameters}
                      scopes={link.authorisation.scopes} omittedParameters={link.authorisation.omittedParameters} scopesComplete={target.scopesComplete}
                      ambiguousSignInFields={target.ambiguousSignInFields} disabled={disabled || saving} /></details>{/if}
                {/if}
                {#if linkClientId}
                  <details name={identityReviewGroup} open={identityLink === link.id} ontoggle={event => {
                    if (!intakeOpen || !event.currentTarget.isConnected) return;
                    if (event.currentTarget.open) identityLink = link.id;
                    else if (identityLink === link.id) identityLink = null;
                  }}>
                    <summary id={`${identityReviewGroup}-${link.id}`}>Compare with Entra sign-in events</summary>
                    {#if intakeOpen && identityLink === link.id}
                      <LinkIdentityComparison clientId={linkClientId} origin={link.origin} headingTag={subheadingTag}
                        disabled={disabled || saving} onclose={() => closeIdentityReview(link.id)} />
                    {/if}
                  </details>
                {/if}
              </div>
            {/if}
            <button class="btn small" type="button" disabled={disabled || saving} onclick={() => void onselect(link.hostname)}>Use {link.hostname} in Lookup</button>
            <CopyButton value={link.hostname} label="Copy hostname" description={`Copy hostname ${link.hostname}`} /><CopyButton value={defangedIndicator(link.hostname)} label="Copy defanged" description={`Copy defanged indicator for ${link.hostname}`} />
            <details><summary>Review exact URL privately</summary><p>Paths, queries and fragments may contain tokens or personal information. They are excluded from the review download.</p><code class="exact">{result.targets.find(target => target.id === link.id)?.exactUrl}</code><button class="btn small" type="button" disabled={disabled || saving} onclick={() => { const target = result?.targets.find(value => value.id === link.id); if (target) void onselect(target.exactUrl); }}>Use exact URL in Lookup</button></details>
          </li>
        {/each}
      </ol>
      {#if report.links.length > PAGE_SIZE}<Pagination currentPage={page} pageCount={Math.ceil(report.links.length / PAGE_SIZE)} setPage={next => { identityLink = null; page = next; }} ariaLabel="Extracted destination pages" />{/if}
      {#if report.links.length || (file && file === reviewedFile)}{#key report.source.digestSha256}
        <MessageCaseSightings hostnames={[...new Set(report.links.map(link => link.hostname))]} originalDigest={file && file === reviewedFile ? report.source.digestSha256 : null} />
      {/key}{/if}
      {#key report.source.digestSha256}<IntakeContextEvidence {report} headingTag={subheadingTag} phoneReview={result.phoneReview} disabled={disabled || saving} onpending={pending => { contextPending = pending; if (pending) clearExcerpts(); }} onchange={context => { if (result && !saving && !disabled) result = { ...result, report: withIntakeDistributionContext(result.report, context) }; }} onreviewchange={updated => { if (result && !saving && !disabled) { clearExcerpts(); result = { ...result, report: updated }; } }} />{/key}
      {#if selectedCount}
        <div class="private-excerpts">
          <button type="button" class="btn small" disabled={locating || contextPending || disabled || saving}
            onclick={() => excerpts ? clearExcerpts() : void locate()}>{excerpts ? 'Hide original passages' : locating ? 'Checking original…' : 'Show exact passages in the selected original'}</button>
          {#if excerptError}<p role="alert">{excerptError}</p>{/if}
          {#if excerpts}
            <p role="status">The exact original matched. Nearby text is private and is not saved, printed or included in the review.</p>
            <ol>{#each excerpts as excerpt (excerpt.start)}
              <li><code dir="auto">{excerpt.before}<mark>{excerpt.match}</mark>{excerpt.after}</code><p class="meta">UTF-16 span [{excerpt.start}, {excerpt.end})</p></li>
            {/each}</ol>
          {/if}
        </div>
      {/if}
      {#if pageMap}{#key pageMap}<PdfPlacementReview map={pageMap} />{/key}{/if}
      {#key report.source.digestSha256}<SelectedInputEvidence {report} {harRedirects} headingTag={subheadingTag} />{/key}
      {#key report.source.digestSha256}<BrandCustomerActionReview disabled={disabled || saving} />{/key}
      {#if report.identityEventReview}{#key report.source.digestSha256}<IdentityEventEvidence review={report.identityEventReview} headingTag={subheadingTag} disabled={disabled || saving} onchange={identityEventReview => { if (result && !saving && !disabled) result = { ...result, report: { ...result.report, identityEventReview } }; }} />{/key}{/if}
      {#if report.identities.length || report.authenticationClaims.length || report.actionHints.length}
        <details><summary>Message identity and requested actions</summary>
          <p>Header results and request parameters are supplied claims. They do not verify sender identity or show that an account was compromised.</p>
          <ul>{#each report.identities as identity}<li>Part {identity.part}: {identity.role.replaceAll('_', ' ')} — {identity.domain}</li>{/each}{#each report.actionHints as hint}<li>Wording to review: {hint.replaceAll('_', ' ')}</li>{/each}</ul>
        </details>
      {/if}
      {#if kind === 'email'}
        <details><summary>Review reported authentication sources</summary>
          {#key report.source.digestSha256}<MailAuthenticationReview headingTag={subheadingTag} review={report.authenticationReview} disabled={disabled || saving} onchange={authenticationReview => { if (result && !saving && !disabled) result = { ...result, report: { ...result.report, authenticationReview } }; }} />{/key}
        </details>
        {#if reviewedFile}{#key report.source.digestSha256}<DkimVerification message={reviewedFile} disabled={disabled || saving} /><ArcHeaderStructure message={reviewedFile} disabled={disabled || saving} />{/key}{/if}
      {/if}
      <div class="actions">{#if onsave}<button type="button" class="btn primary" disabled={saving || disabled || contextPending} onclick={() => void save()}>{saving ? 'Saving…' : 'Save review in Case'}</button>{/if}
        {#if !phoneOnly || !selectedCount}<button type="button" class="btn" disabled={contextPending || disabled || saving} onclick={downloadReview}>Download review</button>{/if}
      </div>
      {#if onsave}<label class="retain"><input type="checkbox" bind:checked={retainOriginal} disabled={saving || disabled}>Also retain the private original, which may contain message bodies, documents, credentials, unselected contact numbers, addresses and exact links</label>{/if}
      <details><summary>Review coverage and source identity</summary><EvidenceTimestamp value={report.reviewedAt} label="review time" /><p>The original’s hash identifies the selected bytes, not its publisher or authenticity.</p><code>{report.source.digestSha256}</code><p>Selected content is reviewed locally. Links, external resources and HAR requests are not opened or replayed. Document review identifies the pages or parts used; encrypted and unsupported content remains explicit.</p>
        {#if report.messageParts.length}<ul>{#each report.messageParts as part}<li>Message part {part.part}{part.parentPart ? ` inside part ${part.parentPart}` : ' (outer message)'} · {part.byteLength} bytes · <code>{part.digestSha256}</code></li>{/each}</ul>{/if}
      </details>
    {/if}
    <p class="status" role="status" aria-live="polite">{message}</p>
</div>

<style>
  .body,fieldset,.links>li,.auth{display:grid;gap:12px;min-width:0}.body{padding-block:14px}fieldset{border:0;padding:0;margin:0}label{display:grid;gap:6px;min-width:0;font-size:var(--text-sm)}input,select,textarea{min-width:0;max-width:100%}textarea{width:100%;resize:vertical}summary{cursor:pointer;min-height:32px;padding-block:4px;line-height:1.5}summary:focus-visible,button:focus-visible{outline:2px solid var(--focus);outline-offset:3px}p,.heading,.subheading{margin:0;overflow-wrap:anywhere}p,li{font-size:var(--text-xs);line-height:1.6}.heading{font-size:var(--text-md)}.subheading{font-size:var(--text-sm)}p{max-width:85ch}code,strong{overflow-wrap:anywhere}.meta{color:var(--muted)}.links{display:grid;gap:20px;margin:0;padding-left:24px}.links>li{display:list-item;border-top:1px solid var(--border);padding-top:12px}.links>li>*+*{margin-top:8px}.actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px}button{justify-self:start;max-width:100%;white-space:normal;text-align:center}.auth{padding:12px;background:var(--panel);border-radius:var(--radius-sm)}.exact{display:block;white-space:pre-wrap;font-size:var(--text-xs);padding-block:8px}.notice,[role=alert]{color:var(--amber)}.retain{display:flex;align-items:start;gap:8px;font-size:var(--text-xs)}.retain input{flex:none;margin-top:4px}.status:empty{display:none}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}@media(max-width:480px){.actions>*{flex:1 1 160px}}
  .private-excerpts{display:grid;gap:8px;min-width:0}
  .link-path{margin:0;display:grid;gap:.3rem;min-width:0}
  .link-path div{display:grid;grid-template-columns:minmax(0,13rem) minmax(0,1fr);gap:.25rem .75rem}
  .link-path dt{color:var(--muted)}
  .link-path dd{margin:0;min-width:0;overflow-wrap:anywhere}
  @media(max-width:480px){.link-path div{grid-template-columns:minmax(0,1fr)}}
  .private-excerpts code{white-space:pre-wrap}
  @media print{.private-excerpts{display:none}}
</style>
