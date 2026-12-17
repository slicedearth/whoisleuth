<script lang="ts">
  import PublicLinkInspector from '#lib/components/PublicLinkInspector.svelte';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  const sections = [{ href: '#inspect', label: 'Inspect a link' }, { href: '#read', label: 'Read the result' }];
</script>

<PublicSeo title="Offline Link Inspector | WHOISleuth" description="Inspect pasted links and displayed destinations locally, without opening them or signing in." path="/link-inspector" />
<PublicReferenceDocument currentHref="/link-inspector" eyebrow="Local review" title="Inspect a link without opening it"
  summary={['See which site a link names and compare it with the address shown to you. No sign-in needed.']} {sections}>
  <section id="inspect" aria-labelledby="inspect-title">
    <h2 id="inspect-title">Review supplied links</h2>
    <p>Paste a link, or open the worked example. Your input stays on this page. Reviewing it doesn’t visit the sites it names or check whether they’re safe.</p>
    <PublicLinkInspector />
  </section>
  <section id="read" aria-labelledby="read-title">
    <h2 id="read-title">Read the result</h2>
    <p><strong>Hostname</strong> is the site name written in the link. <strong>Registrable domain</strong> is the domain without its subdomains. Neither tells you who runs the site. A different displayed hostname is a reason to look closer, not a verdict.</p>
    <p>An address inside another link is text supplied by that link. It doesn’t tell you where a browser would be sent.</p>
    <details><summary>What stays on this page?</summary>
      <p>Editing clears the previous result but keeps your edited text. Clearing the form or leaving the page removes both. Printing this guide leaves out the inspector. Copying puts the selected value on your clipboard, where it stays when you clear the form.</p>
      <p>The page still loads its own files and can check your WHOISleuth session. It doesn’t send your input. For files and messages, see the <a href="/resources#tool-lookup-input">offline intake guide</a>.</p>
    </details>
  </section>
</PublicReferenceDocument>
