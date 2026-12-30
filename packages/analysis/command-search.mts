/** Keep option names atomic. In particular --summary does not match --summary-json. */
export function commandTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
}

const alternatives = new Map<string, string[]>([
  ['compare', ['diff', 'comparison']],
  ['differences', ['diff']],
  ['certificate', ['tls']],
  ['certificates', ['certificate', 'tls']],
  ['cert', ['certificate']],
  ['email', ['mail', 'message']],
  ['e-mail', ['mail', 'message']],
  ['hostname', ['domain']],
  ['expiry', ['expiration']],
  ['analyse', ['analysis', 'review']],
  ['transfer', ['handoff', 'export']],
]);

export function matchesCommandTerms(terms: readonly string[], text: string, flags: readonly string[]): boolean {
  return terms.every(term => term.startsWith('--')
    ? flags.includes(term)
    : text.includes(term) || alternatives.get(term)?.some(alias => text.includes(alias)));
}

/** The listed jobs of one command that a search names in full. They explain why it was found. */
export function matchingTasks(terms: readonly string[], tasks: readonly string[]): readonly string[] {
  return terms.length ? tasks.filter(task => matchesCommandTerms(terms, task.toLowerCase(), [])) : [];
}

/** Suggest only a known public name, never query text. One edit or adjacent swap. */
export function suggestTerm(query: string, dictionary: Iterable<string>): string | null {
  const input = query.trim().toLowerCase();
  if (input.length < 4 || input.length > 64 || !/^[a-z0-9-]+$/u.test(input)) return null;
  for (const word of dictionary) {
    const candidate = word.toLowerCase();
    if (candidate === input || Math.abs(candidate.length - input.length) > 1) continue;
    let i = 0;
    while (i < input.length && candidate[i] === input[i]) i++;
    if (input.length === candidate.length) {
      if (input.slice(i + 1) === candidate.slice(i + 1) ||
          (candidate[i] === input[i + 1] && candidate[i + 1] === input[i] &&
           input.slice(i + 2) === candidate.slice(i + 2))) return word;
    } else if (input.length < candidate.length
      ? input.slice(i) === candidate.slice(i + 1)
      : input.slice(i + 1) === candidate.slice(i)) return word;
  }
  return null;
}
