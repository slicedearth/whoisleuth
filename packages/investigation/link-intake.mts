import { canonicalRegistrableDomain } from '../analysis/registrable-domain.mts';
import { parseCredentialFreeHttpUrl } from '../evidence/lookup-target.mts';
import { MAX_INTAKE_LINKS, MAX_INTAKE_URL_LENGTH, MAX_EMBEDDED_LINK_DEPTH, MAX_AUTH_SCOPES,
  type AuthorisationLinkReview, type IntakeLink, type IntakeTarget, type IntakeDestinationProjection, type SignInInputField } from '../contracts/message-intake.mts';
export type LinkIntake = Readonly<{
  links: readonly IntakeLink[];
  targets: readonly IntakeTarget[];
  rejected: number;
  bounded: boolean;
  limitations: readonly string[];
}>;

const EXCLUDED_INPUTS = {
  malformed: 'Malformed or overlong links were not reviewed',
  credentials: 'Links containing credentials were not reviewed',
  protocol: 'Non-HTTP(S) links were not reviewed',
  port: 'Links using non-default ports were not reviewed',
  host: 'IP-address or non-registrable-host links were not reviewed',
  qrNetwork: 'QR network settings were not interpreted',
  qrContact: 'QR contact details were not interpreted',
  qrProtocol: 'QR non-HTTP(S) payloads were not interpreted',
  qrHost: 'QR hostnames without an HTTP(S) scheme were not offered for collection',
  qrText: 'QR text without an HTTP(S) link was not interpreted',
} as const;
type ExcludedInput = keyof typeof EXCLUDED_INPUTS;

const AUTH_KEYS = ['client_id', 'scope', 'redirect_uri', 'response_type', 'prompt'] as const;
const EMBEDDED_KEYS = new Set(['url', 'u', 'target', 'redirect', 'redirect_uri', 'redirect_url', 'return', 'returnurl', 'continue', 'next', 'dest', 'destination']);
const safeIdentifier = (value: string | null): string | null => value && /^[a-zA-Z0-9._~:-]{1,160}$/u.test(value) ? value : null;
const tokens = (value: string | null): string[] => (value ?? '').split(/\s+/u).filter(Boolean);

/**
 * The retained authorisation review and, separately for the transient comparison path, whether the scope declaration
 * itself is complete: stated once, and every token retained within the token format and count bound. Another omitted
 * parameter does not make the scope list incomplete.
 */
function readAuthorisationLink(url: URL): Readonly<{ review: AuthorisationLinkReview; scopesComplete: boolean }> | null {
  const params = url.searchParams;
  const authorisation = params.has('client_id') && (params.has('scope') || params.has('response_type') || params.has('redirect_uri'));
  const device = /\/(?:device|devicecode|devicelogin)(?:\/|$)/iu.test(url.pathname);
  if (!authorisation && !device) return null;
  const duplicateParameters = AUTH_KEYS.filter(key => params.getAll(key).length > 1);
  const single = (key: typeof AUTH_KEYS[number]) => duplicateParameters.includes(key) ? null : params.get(key);
  const scopes = tokens(single('scope'));
  const retainedScopes = scopes.filter(scope => /^[a-zA-Z0-9._:/-]{1,160}$/u.test(scope)).slice(0, MAX_AUTH_SCOPES);
  const redirect = parseCredentialFreeHttpUrl(single('redirect_uri'), MAX_INTAKE_URL_LENGTH);
  const responseTypes = tokens(single('response_type')).filter(value => ['code', 'token', 'id_token', 'none'].includes(value));
  const prompt = tokens(single('prompt')).filter(value => ['none', 'login', 'consent', 'select_account', 'create'].includes(value));
  return {
    review: {
      kind: authorisation ? 'authorisation_parameters' : 'device_code_reference',
      clientId: safeIdentifier(single('client_id')), scopes: retainedScopes,
      redirectOrigin: redirect?.origin ?? null, responseTypes, prompt, duplicateParameters,
      omittedParameters: scopes.length !== retainedScopes.length || (params.has('client_id') && !safeIdentifier(single('client_id')))
        || (params.has('redirect_uri') && !redirect) || tokens(single('response_type')).length !== responseTypes.length
        || tokens(single('prompt')).length !== prompt.length,
    },
    scopesComplete: !duplicateParameters.includes('scope') && scopes.length > 0 && scopes.length === retainedScopes.length
      && single('scope') === scopes.join(' '),
  };
}

export function refangIntakeUrl(raw: string): string {
  // Only the scheme and authority are defanged. Path/query/fragment bytes may be
  // significant to an exact supplied target, even when they resemble defanging.
  return raw.replace(/^(https?|hxxps?)(?::|\[:\])\/\/([^/?#]*)/iu, (_match, scheme: string, authority: string) =>
    `${scheme.toLowerCase().replace('hxxp', 'http')}://${authority.replace(/\[\.\]|\(\.\)/gu, '.')}`);
}

const HTTP_PREFIX = /^(?:https?|hxxps?)(?::|\[:\])\/\//iu;
const AUTH_COMPARED_PARAMETERS = ['client_id', 'redirect_uri', 'scope'] as const;

/** Prose cleanup is useful for extraction but must not decide any sign-in field it could have changed. */
function ambiguousSignInFields(original: string | undefined, parsed: URL): SignInInputField[] {
  if (original === undefined) return [];
  const untrimmed = parseCredentialFreeHttpUrl(refangIntakeUrl(original), MAX_INTAKE_URL_LENGTH);
  if (!untrimmed) return ['origin', 'tenant', ...AUTH_COMPARED_PARAMETERS];
  return [
    ...(untrimmed.origin !== parsed.origin ? ['origin' as const] : []),
    ...(untrimmed.pathname !== parsed.pathname ? ['tenant' as const] : []),
    ...AUTH_COMPARED_PARAMETERS.filter(key => JSON.stringify(untrimmed.searchParams.getAll(key)) !== JSON.stringify(parsed.searchParams.getAll(key))),
  ];
}

function proseUrl(value: string): string {
  // Prose delimiters are not part of a URL; balanced path brackets are. Direct
  // supplied links bypass this text-scanning cleanup entirely.
  let result = value.replace(/[.,;!?]+$/u, '');
  let round = 0, square = 0;
  for (const char of result) {
    if (char === '(') round++;
    else if (char === ')') round--;
    else if (char === '[') square++;
    else if (char === ']') square--;
  }
  for (;;) {
    const end = result.at(-1);
    if (end === ')' && round < 0) round++;
    else if (end === ']' && square < 0) square++;
    else return result;
    result = result.slice(0, -1).replace(/[.,;!?]+$/u, '');
  }
}

function admittedDestination(url: URL, registrationDomain: string, normalisation: string[] = []): IntakeDestinationProjection {
  return { state: 'parsed', hostname: url.hostname, origin: url.origin, registrationDomain,
    hasPrivateLocation: url.pathname !== '/' || Boolean(url.search || url.hash), normalisation };
}

export function projectIntakeDestination(value: string, allowBareHostname = false): IntakeDestinationProjection {
  const empty = (state: 'missing' | 'unsupported'): IntakeDestinationProjection => ({ state, hostname: null, origin: null, registrationDomain: null, hasPrivateLocation: false, normalisation: [] });
  if (value.length > MAX_INTAKE_URL_LENGTH) return empty('unsupported');
  const bounded = value.trim();
  if (!bounded) return empty('missing');
  if (/[\s\\\p{Cf}]/u.test(bounded)) return empty('unsupported');
  const explicitScheme = HTTP_PREFIX.test(bounded);
  if (!explicitScheme && !allowBareHostname) return empty('unsupported');
  const refanged = refangIntakeUrl(explicitScheme ? bounded : `https://${bounded}`);
  const parsed = parseCredentialFreeHttpUrl(refanged, MAX_INTAKE_URL_LENGTH);
  const registrationDomain = parsed && canonicalRegistrableDomain(parsed.hostname);
  if (!parsed || !registrationDomain || parsed.port) return empty('unsupported');
  return admittedDestination(parsed, registrationDomain, [
    ...(!explicitScheme ? ['assumed_https_for_hostname_parsing'] : []),
    ...(refanged !== (explicitScheme ? bounded : `https://${bounded}`) ? ['refanged_scheme_or_authority'] : []),
    ...(/[^\x00-\x7f]/u.test(bounded.split(/[/?#]/u).slice(0, explicitScheme ? 3 : 1).join('/')) ? ['unicode_hostname_to_ascii'] : []),
  ]);
}

export function compareIntakeDestinations(displayed: IntakeDestinationProjection, destination: IntakeDestinationProjection): 'same_host' | 'different_host' | 'insufficient_evidence' {
  return displayed.state !== 'parsed' || destination.state !== 'parsed' ? 'insufficient_evidence'
    : displayed.hostname === destination.hostname ? 'same_host' : 'different_host';
}

function displayedHost(value: string): string | null {
  return projectIntakeDestination(value, true).hostname;
}

/** No resolution or request occurs here; embedded targets remain supplied text. */
export function createLinkIntake() {
  const links: IntakeLink[] = [], targets: IntakeTarget[] = [];
  const seen = new Set<string>();
  const exclusions = new Map<ExcludedInput, number>();
  let rejected = 0, bounded = false;
  function exclude(reason: ExcludedInput, isLink = true): void {
    if (isLink) rejected++;
    exclusions.set(reason, (exclusions.get(reason) ?? 0) + 1);
  }
  function add(raw: string, source: IntakeLink['source'], displayed = '', parentId: string | null = null, depth = 0, location?: IntakeLink['location'], proseSpelling?: string): void {
    if (links.length >= MAX_INTAKE_LINKS) { bounded = true; return; }
    const value = refangIntakeUrl(raw.trim());
    const url = parseCredentialFreeHttpUrl(value, MAX_INTAKE_URL_LENGTH);
    if (!url) {
      let reason: ExcludedInput = 'malformed';
      if (value.length <= MAX_INTAKE_URL_LENGTH && !/[\x00-\x20\x7f]/u.test(value)) {
        try {
          const parsed = new URL(value);
          if (!['http:', 'https:'].includes(parsed.protocol)) reason = 'protocol';
          else if (parsed.username || parsed.password) reason = 'credentials';
        } catch { /* Retain only the fixed malformed-input category. */ }
      }
      exclude(reason); return;
    }
    if (url.port) { exclude('port'); return; }
    const registrationDomain = canonicalRegistrableDomain(url.hostname);
    if (!registrationDomain) { exclude('host'); return; }
    const shown = displayedHost(displayed);
    const authorisation = readAuthorisationLink(url);
    const ambiguous = proseSpelling && authorisation?.review.kind === 'authorisation_parameters'
      ? ambiguousSignInFields(proseSpelling, url) : [];
    const key = JSON.stringify([url.href, source, parentId, shown, location ?? null, ...ambiguous]);
    if (seen.has(key)) return;
    seen.add(key);
    const id = `link-${links.length + 1}`;
    // Compare the already admitted canonical URL, not its differently bounded raw spelling.
    const compared = compareIntakeDestinations(projectIntakeDestination(displayed, true), admittedDestination(url, registrationDomain));
    links.push({ id, origin: url.origin, hostname: url.hostname, registrationDomain,
      source, ...(location ? { location } : {}), parentId, displayedHostname: shown, displayedDestination: compared === 'insufficient_evidence' ? 'not_a_hostname' : compared,
      hasPrivateLocation: url.pathname !== '/' || Boolean(url.search || url.hash), authorisation: authorisation?.review ?? null });
    // Scope completeness travels only with the transient exact target, not in the retained report.
    targets.push({ id, exactUrl: url.href,
      ...(authorisation?.review.kind === 'authorisation_parameters' ? {
        scopesComplete: authorisation.scopesComplete, ...(ambiguous.length ? { ambiguousSignInFields: ambiguous } : {}),
      } : {}) });
    for (const [name, value] of url.searchParams) {
      if (!EMBEDDED_KEYS.has(name.toLowerCase()) || !HTTP_PREFIX.test(value)) continue;
      if (depth >= MAX_EMBEDDED_LINK_DEPTH) { bounded = true; continue; }
      add(value, 'embedded_parameter', '', id, depth + 1, location);
    }
  }
  function addText(text: string, source: IntakeLink['source'] = 'text', location?: IntakeLink['location']): void {
    const whole = text.trim();
    if (HTTP_PREFIX.test(whole) && !/[\s<>"'`]/u.test(whole)) { add(whole, source, '', null, 0, location); return; }
    // The caller admits bytes before this scan; iteration stops at the work bound.
    for (const match of text.matchAll(/(?:https?|hxxps?)(?::|\[:\])\/\/[^\s<>"'`]+/giu)) {
      const extracted = match[0].length > MAX_INTAKE_URL_LENGTH ? match[0] : proseUrl(match[0]);
      add(extracted, source, '', null, 0, location, extracted === match[0] ? undefined : match[0]);
      if (links.length >= MAX_INTAKE_LINKS) { bounded = true; break; }
    }
  }
  function addQr(text: string, source: 'qr' | 'document_qr' = 'qr', location?: IntakeLink['location']): void {
    const value = refangIntakeUrl(text.trim());
    const scheme = /^([a-z][a-z0-9+.-]*):/iu.exec(value)?.[1]?.toLowerCase();
    if (/^WIFI:/iu.test(value)) { exclude('qrNetwork', false); return; }
    if (/^(?:BEGIN:VCARD|MECARD:)/iu.test(value)) { exclude('qrContact', false); return; }
    if (scheme && !['http', 'https'].includes(scheme)) { exclude('qrProtocol', false); return; }
    if (!/(?:https?|hxxps?):\/\//iu.test(value)) {
      exclude(displayedHost(value) ? 'qrHost' : 'qrText', false); return;
    }
    addText(value, source, location);
  }
  return { add, addText, addQr, result: (): LinkIntake => ({ links: [...links], targets: [...targets], rejected, bounded,
    limitations: (Object.keys(EXCLUDED_INPUTS) as ExcludedInput[]).flatMap(reason => {
      const count = exclusions.get(reason);
      return count ? [`${EXCLUDED_INPUTS[reason]} (${count}).`] : [];
    }),
  }) };
}
