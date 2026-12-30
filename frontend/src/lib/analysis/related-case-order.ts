const names = new Intl.Collator('en', { numeric: true });

/** Presentation only. Retained relationship members and exports keep their original order. */
export function compareCaseDomains(a: { domain: string }, b: { domain: string }): number {
  return names.compare(a.domain, b.domain);
}
