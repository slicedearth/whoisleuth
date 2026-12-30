import { generateTyposquatCandidateSet, MUTATION_LABELS } from './typosquat-generator.ts';
import { analyzeDomainIdn } from './idn-confusables.ts';

export type KeyboardLayoutId = 'qwerty' | 'azerty' | 'qwertz' | 'all';

/** A reserved name with a hyphen, so the word and separator families have something to change. */
export const FAMILY_PREVIEW_REFERENCE = 'example-shop.example';
const PREVIEW_TLDS = ['example', 'invalid'];
const PREVIEW_TERM = 'support';

/** What the entered name needs before this family can produce anything. */
const REQUIREMENTS: Readonly<Record<string, string>> = Object.freeze({
  separator_omission: 'Needs a hyphenated name.',
  word_reordering: 'Needs two to four words.',
  dictionary_token_replacement: `Needs a hyphenated name and a custom term, here “${PREVIEW_TERM}”.`,
  tld_typo: 'Needs a .com, .net or .org name.',
  tld_substitution: 'Needs a full domain and another TLD.',
});

export type DiscoveryFamilyPreview = Readonly<{
  id: string;
  label: string;
  reference: string;
  /** Null when only the ending changes, because the changed name would not be a reserved one. */
  domain: string | null;
  ending: Readonly<{ from: string; to: string }> | null;
  unicode: string;
  requirement: string;
}>;

/** One fictional result for each family, made by the generator the page itself runs. */
export function discoveryFamilyPreviews(
  families: readonly string[], keyboardLayout: KeyboardLayoutId,
): readonly DiscoveryFamilyPreview[] {
  return families.flatMap((id): DiscoveryFamilyPreview[] => {
    const endingOnly = id === 'tld_typo';
    const reference = endingOnly ? 'example.com' : FAMILY_PREVIEW_REFERENCE;
    const generated = generateTyposquatCandidateSet(reference, PREVIEW_TLDS, {
      preset: 'custom', mutationTypes: [id], keyboardLayout,
      dictionaryTerms: id === 'dictionary_token_replacement' ? PREVIEW_TERM : '',
    });
    const domain = generated.candidates[0]?.domain;
    if (!domain) return [];
    const idn = analyzeDomainIdn(domain);
    return [{
      id,
      label: (MUTATION_LABELS as Record<string, string>)[id] ?? id.replaceAll('_', ' '),
      reference,
      domain: endingOnly ? null : domain,
      ending: endingOnly ? { from: '.com', to: domain.slice(domain.lastIndexOf('.')) } : null,
      unicode: idn?.hasIdn ? String(idn.unicodeDomain || '') : '',
      requirement: REQUIREMENTS[id] ?? '',
    }];
  });
}
