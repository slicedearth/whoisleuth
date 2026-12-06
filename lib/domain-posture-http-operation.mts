import { classifyQuery } from './classify.mts';
import { parseInheritedDnsSelection } from './dns-inheritance-review.mts';
import { normalizeAuditDomain, normalizeDkimSelectorGroups, normalizeMailProtectionProfile, type checkDomainPosture } from './domain-posture.mts';

function invalid(error: string) {
  return { ok: false as const, status: 400, body: { error } };
}

/** Prepare only after the host admits the request. The host owns the lease
 * and decides whether its connection lifecycle supplies cancellation. */
export function prepareDomainPostureHttpOperation(params: Readonly<Record<string, unknown>>) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  if (!q) return invalid('Missing query parameter "q"');
  let classified;
  try { classified = classifyQuery(q); }
  catch { return invalid('Invalid query'); }
  if (classified.type !== 'domain') return invalid('Domain posture audits only support domain names.');
  const domain = normalizeAuditDomain(classified.value);
  if (!domain) return invalid('Invalid domain name for posture audit.');
  const selectors = normalizeDkimSelectorGroups(
    String(params.selectors || '').split(','), String(params.retiredSelectors || '').split(','),
  );
  const mailProtectionProfile = normalizeMailProtectionProfile(params.mailProfile);
  let includeInheritedDns;
  try { includeInheritedDns = parseInheritedDnsSelection(params.includeInheritedDns); }
  catch { return invalid('includeInheritedDns must be 1 when requested.'); }
  return {
    ok: true as const,
    run(check: typeof checkDomainPosture, signal?: AbortSignal) {
      return check(domain, {
        ...selectors, mailProtectionProfile,
        ...(includeInheritedDns ? { includeInheritedDns } : {}),
        ...(signal ? { signal } : {}),
      });
    },
  };
}
