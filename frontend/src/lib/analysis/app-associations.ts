import { array, domain, exact, record, text } from '../../../../packages/evidence/artifact-structure.mts';

function strings(raw: unknown, key: string) {
  return array(raw, key, 32).map(value => text(value, key, 300));
}
function fingerprint(raw: unknown) {
  const value = text(raw, 'signing certificate SHA-256', 95);
  if (!/^(?:[\da-f]{64}|(?:[\da-f]{2}:){31}[\da-f]{2})$/iu.test(value)) throw new TypeError('Use a full certificate SHA-256.');
  return value.replaceAll(':', '').toLowerCase();
}

function androidRules(raw: unknown, app: string) {
  const out = new Set<string>();
  for (const value of array(raw, 'asset links', 40)) {
    const entry = record(value, 'statement');
    // Delegated statements could change the set. Never silently discard them.
    if (entry.include !== undefined) return null;
    const target = record(entry.target, 'target');
    if (target.namespace !== 'android_app' || target.package_name !== app ||
      !strings(entry.relation, 'relation').includes('delegate_permission/common.handle_all_urls')) continue;
    if (entry.relation_extensions !== undefined) return null;
    for (const digest of array(target.sha256_cert_fingerprints, 'certificate list', 16, 1)) {
      const key = fingerprint(digest);
      if (out.has(key)) return null;
      out.add(key);
    }
  }
  return out;
}

function appleRule(raw: unknown, app: string, path: string) {
  const association = record(raw, 'applinks');
  if (association.defaults !== undefined) return 'Not compared · association defaults';
  const matches = array(association.details, 'app site association', 40).filter(value => {
    const entry = record(value, 'app details');
    return entry.appID === app || (entry.appIDs !== undefined && strings(entry.appIDs, 'app IDs').includes(app));
  });
  if (!matches.length) return 'No matching app entry';
  const entry = record(matches[0], 'app details');
  if (entry.defaults !== undefined) return 'Not compared · app defaults';
  if (matches.length !== 1 || entry.paths !== undefined || entry.appID !== undefined && entry.appIDs !== undefined) {
    return 'Not compared · overlapping or legacy declarations';
  }
  // Only the first applicable component decides. Unknown conditions earlier in
  // the list preclude any conclusion from later wildcard or allow rules.
  for (const value of array(entry.components, 'components', 100)) {
    const rule = record(value, 'component');
    if (Object.keys(rule).some(key => !['/', 'exclude', 'comment'].includes(key)) ||
      (rule.exclude !== undefined && typeof rule.exclude !== 'boolean') ||
      typeof rule['/'] !== 'string' || !/^\/[a-z0-9._~/-]*\*?$/iu.test(rule['/'])) return 'Not compared · unsupported component';
    const pattern = rule['/'];
    if (pattern.endsWith('*') ? path.startsWith(pattern.slice(0,-1)) : path === pattern) {
      return rule.exclude ? 'Path excluded' : 'Path included';
    }
  }
  return 'No matching path';
}

function related(raw: unknown, host: string, relyingParty: unknown) {
  const id = text(relyingParty, 'relying party ID', 253);
  domain(id, 'relying party ID');
  if (host === id || host.endsWith('.' + id)) return 'Same or subordinate host · no related-origin entry needed';
  if (raw === null) return 'Related-origin declaration not supplied';
  const origins = strings(record(raw, 'related origins').origins, 'declared origins');
  if (new Set(origins).size !== origins.length || origins.some(value =>
    !value.startsWith('https://') || !URL.canParse(value) || new URL(value).origin !== value)) {
    return 'Not compared · repeated or unsupported origins';
  }
  return origins.includes('https://' + host) ? 'Exact origin listed' : 'Exact origin not listed';
}

export function reviewAssociations(raw: unknown) {
  const input = exact(raw, ['host', 'path', 'android', 'assetlinks', 'apple', 'applinks', 'rpId', 'relatedOrigins'], 'association file');
  const host = text(input.host, 'site host', 253), path = text(input.path, 'path', 500);
  domain(host, 'site host');
  if (!/^\/[a-z0-9._~/-]*$/iu.test(path) || path.split('/').some(part => part === '.' || part === '..')) {
    throw new TypeError('Use a literal ASCII path without a query, escapes or dot segments.');
  }
  const seen = new Set<string>();
  function identify(id: unknown, version: unknown, platform: string) {
    const name = text(id, 'app ID', 200), release = text(version, 'release', 64);
    if (!/^[\w.-]+$/u.test(name) || !/^[\w.+-]+$/u.test(release)) throw new TypeError('Use app IDs and short version labels.');
    const key = [platform, name, release].join(' ');
    if (seen.has(key)) throw new TypeError('Separate competing declarations of the same app version.');
    seen.add(key);
    return { name, release };
  }
  const android = array(input.android, 'manifest excerpts', 24).map(value => {
    const app = exact(value, ['package', 'version', 'httpsHosts', 'certificate'], 'manifest declaration');
    const {name, release} = identify(app.package, app.version, 'Android');
    const rule = input.assetlinks === null ? null : androidRules(input.assetlinks, name);
    const declared = app.httpsHosts === null ? null : strings(app.httpsHosts, 'manifest hosts');
    const signer = app.certificate === null ? null : fingerprint(app.certificate);
    return {name, release, signer, result: !rule || !declared || !signer ? 'Not compared · missing, repeated or dynamic declaration'
      : declared.some(value => value.includes('*')) ? 'Not compared · wildcard manifest host'
      : !declared.includes(host) ? 'Exact host not listed in manifest'
      : rule.has(signer) ? 'Host and signer listed' : 'Signer not listed for this app'};
  });
  const apple = array(input.apple, 'entitlements', 24).map(value => {
    const app = exact(value, ['identifier', 'version', 'domains'], 'app entitlement');
    const {name, release} = identify(app.identifier, app.version, 'Apple');
    return {name, release, result: app.domains === null || input.applinks === null ? 'Not compared · missing declaration'
      : !strings(app.domains, 'associated domains').includes('applinks:' + host) ? 'Exact host entitlement not listed'
      : appleRule(input.applinks, name, path)};
  });
  return {host, path, android, apple, passkey: input.rpId === null ? 'No relying party supplied' :
    related(input.relatedOrigins, host, input.rpId)};
}
