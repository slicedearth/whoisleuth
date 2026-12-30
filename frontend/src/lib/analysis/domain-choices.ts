import { normalizeDomain } from '../../../../packages/evidence/domain-name.mts';

/** The most domains that one control offers at a time. A list up to this size needs no search. */
export const MAX_DOMAIN_CHOICES = 100;

/** The domains that match a search, closest first, and how many match in all. A chosen domain is always among them. */
export function domainChoices(domains: readonly string[], search: string, chosen = ''): Readonly<{ shown: readonly string[]; matching: number; exact: string | null }> {
  const typed = search.trim().toLowerCase(), terms = [...new Set([typed, normalizeDomain(typed) || typed])];
  const exact = domains.find(domain => typed && terms.includes(domain)) ?? null;
  const starts: string[] = [], contains: string[] = [];
  for (const domain of domains) {
    if (domain === exact) continue;
    if (terms.some(term => domain.startsWith(term))) starts.push(domain);
    else if (terms.some(term => domain.includes(term))) contains.push(domain);
  }
  const matches = [...exact ? [exact] : [], ...starts, ...contains], shown = matches.slice(0, MAX_DOMAIN_CHOICES);
  return { shown: chosen && !shown.includes(chosen) ? [chosen, ...shown] : shown, matching: matches.length, exact };
}
