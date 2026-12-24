// Static prerendering cannot place SvelteKit's page-specific bootstrap hashes
// in one deployment-wide response header. This response policy therefore
// provides an immediate, conservative baseline while the generated HTML meta
// policy applies the stricter per-page script hashes. Browsers enforce both
// policies, so this allowance does not replace the hash restriction.
const HTTP_BASELINE_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "base-uri 'self'",
  "form-action 'self'",
  'frame-src https://challenges.cloudflare.com',
  "frame-ancestors 'none'",
].join('; ');

// This single, self-contained worker receives local images, never script
// sources. Its policy allows only Wasm compilation, no fetches or imports.
export const REGION_SEARCH_WORKER_POLICY = "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'; frame-ancestors 'none'";

export {
  HTTP_BASELINE_CONTENT_SECURITY_POLICY,
};
