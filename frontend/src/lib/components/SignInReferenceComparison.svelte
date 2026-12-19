<script lang="ts">
  import { checkReturnUri } from '#lib/analysis/return-uri.ts';
  import { tick } from 'svelte';
  import { SIGN_IN_COMPARISON_LABELS, SIGN_IN_FIELD_LABELS, compareSignInReference, readReportedSignIn, readSignInReference,
    type SignInReferenceComparison } from '../../../../packages/workspace/brand-sign-in-reference.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  /**
   * The admitted link's `origin`, `exactUrl` and declared return origin stay in this transient panel; they are read for
   * the reported side only and the return address is never opened.
   */
  let { origin: reportedOrigin, exactUrl, clientId, redirectOrigin = null, duplicateParameters = [], scopes: reportedScopes = [], omittedParameters = true, scopesComplete = undefined, ambiguousSignInFields = [], disabled = false }: {
    origin: string; exactUrl: string; clientId: string | null; redirectOrigin?: string | null; duplicateParameters?: readonly string[];
    scopes?: readonly string[]; omittedParameters?: boolean; scopesComplete?: boolean | undefined; ambiguousSignInFields?: readonly string[] | undefined; disabled?: boolean;
  } = $props();
  // The reference starts empty: no value is copied from the reported request.
  let market = $state(''), origin = $state(''), tenantId = $state(''), applicationId = $state(''), returnOrigin = $state(''), expectedScopes = $state(''), reviewedOn = $state('');
  let result = $state.raw<SignInReferenceComparison | null>(null), error = $state('');
  let registered = $state(''), comparison = $state<string | null>(null);
  let resultHeading = $state<HTMLElement>();
  function changed() { comparison = null; result = null; error = ''; }
  // A different reported request starts a fresh comparison rather than reusing an earlier reference or result.
  $effect(() => { void reportedOrigin; void exactUrl; void clientId; void redirectOrigin; void duplicateParameters; void reportedScopes; void omittedParameters; void scopesComplete; void ambiguousSignInFields;
    registered = ''; market = ''; origin = ''; tenantId = ''; applicationId = ''; returnOrigin = ''; expectedScopes = ''; reviewedOn = ''; changed(); });
  async function compare(event: SubmitEvent) {
    event.preventDefault();
    if (disabled) return;
    try {
      const reference = readSignInReference({ market, origin, tenantId, applicationId, returnOrigin, scopes: expectedScopes, reviewedAt: reviewedOn ? `${reviewedOn}T00:00:00Z` : '' }, new Date().toISOString());
      comparison = checkReturnUri(registered, { exactUrl, redirectOrigin, duplicateParameters, ambiguousSignInFields });
      result = compareSignInReference(reference, readReportedSignIn({ origin: reportedOrigin, exactUrl, redirectOrigin, duplicateParameters, scopes: reportedScopes, omittedParameters, ambiguousSignInFields,
        ...(scopesComplete === undefined ? {} : { scopesComplete }) }, clientId));
      error = '';
      await tick(); resultHeading?.focus();
    } catch (cause) {
      result = null;
      error = cause instanceof TypeError ? cause.message : 'The reference could not be compared.';
    }
  }
  const rows = $derived(result ? [
    { label: 'Sign-in origin', expected: result.reference.origin, reported: result.reported.origin, state: result.fields.origin },
    { label: 'Tenant', expected: result.reference.tenantId, reported: result.reported.tenantId, state: result.fields.tenant },
    { label: 'Application', expected: result.reference.applicationId, reported: result.reported.applicationId, state: result.fields.application },
    // Shown only when an expected return origin was entered.
    ...(result.reference.returnOrigin === null ? [] : [{ label: 'Return origin', expected: result.reference.returnOrigin,
      reported: result.reported.returnOriginDuplicated ? 'Repeated in the request; not used' : result.reported.returnOrigin, state: result.fields.returnOrigin }]),
  ] : []);
</script>

<section class="sign-in-reference" aria-label="Expected sign-in application comparison">
  <p>Enter the sign-in details for one market from a source you reviewed independently, not from this link. They stay in this panel and are not saved, downloaded or sent.</p>
  {#if ambiguousSignInFields.length}<p>Punctuation next to the extracted link may be part of the URL. Paste the complete URL on its own to compare the affected fields.</p>{/if}
  <form onsubmit={compare}>
    <fieldset {disabled}>
      <legend class="sr-only">Reviewed sign-in reference</legend>
      <label>Market<input bind:value={market} oninput={changed} required maxlength="20" placeholder="AU or GLOBAL" autocomplete="off" spellcheck="false"></label>
      <label>Expected HTTPS sign-in origin<input bind:value={origin} oninput={changed} required maxlength="2048" type="url" placeholder="https://login.example" autocomplete="off" spellcheck="false"></label>
      <label>Expected tenant (optional)<input bind:value={tenantId} oninput={changed} maxlength="253" autocomplete="off" spellcheck="false"></label>
      <label>Expected application ID (optional)<input bind:value={applicationId} oninput={changed} maxlength="160" autocomplete="off" spellcheck="false"></label>
      <label>Expected return origin (optional)<input bind:value={returnOrigin} oninput={changed} maxlength="2048" type="url" placeholder="https://app.example" autocomplete="off" spellcheck="false"></label>
      <label class="wide">Exact registered return URI (optional)<input bind:value={registered} oninput={changed} maxlength="8192" autocomplete="off" spellcheck="false" placeholder="https://app.example/callback"></label>
      <label class="wide">Expected scopes (optional, separated by spaces)<input bind:value={expectedScopes} oninput={changed} maxlength="10304" placeholder="openid profile" autocomplete="off" spellcheck="false"></label>
      <label>Reference reviewed on<input bind:value={reviewedOn} oninput={changed} required type="date"></label>
      <button class="btn" type="submit">Compare with reviewed reference</button>
    </fieldset>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <div class="result" data-state={result.state}>
      <p class="state" bind:this={resultHeading} tabindex="-1"><strong>{SIGN_IN_COMPARISON_LABELS[result.state]}</strong> · {result.reference.market} · reference reviewed <time datetime={result.reference.reviewedAt.slice(0, 10)}>{formatEvidenceDate(result.reference.reviewedAt.slice(0, 10))}</time></p>
      {#if comparison}<p><strong>Registered URI · {comparison}</strong> · separate from the application check above.</p>{/if}
      <ul class="fields" aria-label="Sign-in fields compared">
        {#each rows as row (row.label)}
          <li>
            <span class="field-name">{row.label} · {SIGN_IN_FIELD_LABELS[row.state]}</span>
            <dl>
              <div><dt>Reviewed reference</dt><dd><code>{row.expected ?? 'Not stated'}</code></dd></div>
              <div><dt>Reported request</dt><dd><code>{row.reported ?? 'Not stated'}</code></dd></div>
            </dl>
          </li>
        {/each}
      </ul>
      {#if result.scopes}
        <section class="scopes" aria-label="Scopes compared">
          <p class="field-name">Scopes · {result.scopes.state === 'compared' ? 'Compared as exact tokens' : 'Not comparable'}</p>
          {#if result.scopes.state === 'not_comparable'}
            <p>{result.scopes.issue === 'repeated' ? 'The request repeats its scope parameter' : result.scopes.issue === 'none_retained' ? 'No readable scope token was retained from the request' : 'The request’s scope declaration was clipped or partly unreadable'}, so its scopes are not compared and are not treated as an empty request.</p>
          {:else if !result.scopes.additional.length && !result.scopes.notStated.length}
            <p>The request states exactly the expected scope tokens.</p>
          {:else}
            <dl>
              <div><dt>Additional requested scopes</dt><dd>{#if result.scopes.additional.length}<ul class="tokens">{#each result.scopes.additional as token (token)}<li><code>{token}</code></li>{/each}</ul>{:else}None{/if}</dd></div>
              <div><dt>Expected scopes not stated</dt><dd>{#if result.scopes.notStated.length}<ul class="tokens">{#each result.scopes.notStated as token (token)}<li><code>{token}</code></li>{/each}</ul>{:else}None{/if}</dd></div>
            </dl>
          {/if}
        </section>
      {/if}
      <details><summary>What this comparison does not establish</summary><ul>{#each result.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>
    </div>
  {/if}
</section>

<style>
  .sign-in-reference,.result,form,fieldset{display:grid;gap:12px;min-width:0}
  p{margin:0}p,li,dt,dd,label,legend{font-size:var(--text-xs);line-height:1.6;overflow-wrap:anywhere}p{color:var(--muted)}
  fieldset{border:0;padding:0;margin:0;grid-template-columns:repeat(2,minmax(0,1fr))}label{display:grid;gap:4px;min-width:0}input{min-width:0;width:100%;min-height:44px}
  button,.wide{grid-column:1/-1}button{justify-self:start;white-space:normal;max-width:100%}
  .scopes{display:grid;gap:6px;border-top:1px solid var(--border);padding-top:8px;min-width:0}.tokens{margin:0;padding-inline-start:1.1rem}
  .state{color:var(--text)}.fields{display:grid;gap:10px;margin:0;padding:0;list-style:none}.fields>li{border-top:1px solid var(--border);padding-top:8px;min-width:0}
  .field-name{font-weight:650}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:4px 0 0}dl>div{min-width:0}dt{color:var(--muted)}dd{margin:0;min-width:0}code{overflow-wrap:anywhere;word-break:break-word}
  details summary{min-height:44px;align-content:center;cursor:pointer;font-size:var(--text-xs)}details ul{margin:8px 0 0;padding-left:22px}
  .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}[role=alert]{color:var(--amber)}
  @media(max-width:540px){fieldset{grid-template-columns:minmax(0,1fr)}}
  @media print{.sign-in-reference{display:none}}
</style>
