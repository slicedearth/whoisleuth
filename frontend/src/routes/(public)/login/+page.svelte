<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import BrandMark from '#lib/components/BrandMark.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import { requestJsonCapped, SMALL_JSON_RESPONSE_BYTES } from '#lib/bounded-json-response.ts';
  import { protectedReturnTarget } from '#lib/workspaces.ts';
  import { isLocalApplication } from '#lib/local-application-context.ts';

  let password=$state('');
  let error=$state('');
  let busy=$state(false);
  let checking=$state(true);
  let localApplication=$state(false);
  let passwordInput=$state<HTMLInputElement|null>(null);

  function returnTarget(){
    return protectedReturnTarget(page.url.searchParams.get('next'),page.url.origin);
  }

  let initialised = false;
  let openingLocal = false;
  onMount(() => {
    // A launch link pasted into this already-open page can be a native
    // fragment navigation, which does not run the router's lifecycle.
    const launchChanged = () => {
      if (initialised && localApplication && window.location.hash && !openingLocal) void openLocalSession();
    };
    window.addEventListener('hashchange', launchChanged);
    return () => window.removeEventListener('hashchange', launchChanged);
  });
  afterNavigate(()=>{
    localApplication=isLocalApplication();
    if (localApplication && window.location.hash && !openingLocal) {
      initialised = true;
      void openLocalSession();
      return;
    }
    if (initialised) return;
    initialised = true;
    void (localApplication ? openLocalSession() : checkSession());
  });

  async function openLocalSession() {
    if (openingLocal) return;
    openingLocal = true;
    let token=window.location.hash.slice(1);
    checking=true;
    try {
      // Ordinary replacement also clears the router URL and history metadata;
      // shallow navigation would retain the launch URL as the underlying page.
      await goto('/login', { replace: true, reset: false, state: page.state });
      if (window.location.hash || page.url.hash || window.location.pathname !== '/login' || page.url.pathname !== '/login') {
        throw new Error('The launch link could not be cleared.');
      }
      if (!token) { await checkSession(); return; }
      if (!/^[a-f0-9]{64}$/u.test(token)) throw new Error('Invalid launch link.');
      const { response }=await requestJsonCapped('/api/local-session', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({token}) }, {maximumBytes:SMALL_JSON_RESPONSE_BYTES,timeoutMs:15_000});
      token='';
      if (!response.ok) throw new Error('Invalid launch link.');
      window.location.replace('/dashboard');
    } catch { error='The local session could not be opened. Check that the application is running, then use its current private launch link.'; }
    finally { token=''; checking=false; openingLocal=false; }
  }

  async function checkSession(){
    checking=true;
    try{
      const { response, body }=await requestJsonCapped('/api/session',{cache:'no-store'},{maximumBytes:SMALL_JSON_RESPONSE_BYTES,timeoutMs:10_000});
      const record=body&&typeof body==='object'&&!Array.isArray(body)?body as Record<string,unknown>:{};
      if(response.ok&&record.authenticated===true){await goto(returnTarget(),{replace: true});return;}
    }catch{
      error=localApplication ? 'The local application could not be reached. Check that it is still running.' : 'The session service could not be reached. You can still try to sign in.';
    }finally{checking=false;}
  }

  async function login(event:SubmitEvent){
    event.preventDefault();
    if(checking||busy)return;
    if(!password){
      error='Enter your password to continue.';
      await tick();
      passwordInput?.focus();
      return;
    }
    busy=true;error='';
    try{
      const { response, body }=await requestJsonCapped('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})},{maximumBytes:SMALL_JSON_RESPONSE_BYTES,timeoutMs:15_000});
      const record=body&&typeof body==='object'&&!Array.isArray(body)?body as Record<string,unknown>:{};
      if(!response.ok)throw new Error(typeof record.error==='string'?record.error:'Sign-in failed');
      password='';
      await goto(returnTarget(),{replace: true});
    }catch(cause){error=cause instanceof Error?cause.message:'Sign-in failed';}
    finally{busy=false;}
    // The field is disabled while signing in, which drops focus; return it so
    // the announced error and a corrected attempt start from the password.
    if(error){await tick();passwordInput?.focus();passwordInput?.select();}
  }
</script>

<PublicSeo
  title="Sign in | WHOISleuth"
  description="Sign in to the protected WHOISleuth investigation console."
  path="/login"
  indexable={false}
/>

<section class="login-view lens-field" aria-labelledby="login-title">
  <div class="login-copy">
    {#if localApplication}<p class="eyebrow">Local application</p>{/if}
    <h1 id="login-title">Continue to WHOISleuth</h1>
    <p>{localApplication ? 'Open the filesystem workspace selected in your terminal.' : 'Use your deployment password to open the investigation console.'}</p>
  </div>
  <div class="login-actions">
    {#if localApplication}
      <section class="login card" aria-labelledby="local-session-title"><div class="mark"><BrandMark /></div><h2 id="local-session-title">Open local workspace</h2><p class="muted">Use the private launch link shown in the terminal. It works only while that application instance is running; a hosting password is not needed.</p>{#if checking}<p role="status">Opening local session…</p>{/if}{#if error}<p class="error" role="alert">{error}</p>{/if}</section>
    {:else}
      <form class="login card" aria-label="Console sign-in" onsubmit={login}>
        <label for="password">Password</label>
        <input id="password" type="password" autocomplete="current-password" bind:value={password} bind:this={passwordInput} disabled={checking||busy} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'password-error' : undefined}>
        {#if error}<p id="password-error" class="error" role="alert">{error}</p>{/if}
        <button class="primary" disabled={checking||busy}>{checking?'Checking session…':busy?'Signing in…':'Sign in'}</button>
      </form>
    {/if}
    <a class="login-demo" href="/demo">Explore a fictional example first <IntelligenceIcon name="arrow-right" size={16} /></a>
  </div>
</section>

<style>
  .login-view{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,420px);gap:22px clamp(30px,6vw,80px);align-items:center;max-width:1020px;margin-inline:auto;padding-block:clamp(12px,4vh,38px)}
  .login-copy::before{content:'';display:block;width:3.25rem;height:4px;border-radius:4px;background:linear-gradient(90deg,var(--brand-mark-primary) 0 56%,transparent 56% 64%,var(--brand-mark-secondary) 64%);margin-bottom:var(--space-4)}
  .login-copy h1{margin:.45rem 0 1rem;font:680 clamp(2rem,4.5vw,3.5rem)/1.1 var(--font-heading);letter-spacing:var(--title-tracking)}
  .login-copy>p{margin:0}.login-copy>p:not(.eyebrow){max-width:42ch;color:var(--muted);font-size:var(--text-md);line-height:1.6}
  .login-actions{display:grid;gap:12px;min-width:0}
  .login-demo{display:inline-flex;align-items:center;gap:6px;min-height:44px;justify-self:start;color:var(--accent);font:600 var(--text-sm) var(--font-sans)}
  .login{width:100%;max-width:none}.login h2{margin:16px 0 3px;font:650 1.35rem var(--font-heading)}
  @media(max-width:780px){.login-view{grid-template-columns:minmax(0,1fr);max-width:440px}.login-copy h1{font-size:clamp(1.7rem,7.5vw,2rem)}}
</style>
