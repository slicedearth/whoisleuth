import {
  lookupQuestionsNeedingEvidence,
  type LookupClaimReadiness,
  type LookupClaimRequirementId,
} from './lookup-claim-readiness.ts';
import { requirementStateLabel } from './lookup-requirement-display.ts';
import type { LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';

export type LookupKeyFactQuestion = Readonly<{
  id: string;
  question: string;
  sources: readonly Readonly<{ label: string; state: string; href: `#${string}` }>[];
}>;

// The value that each source supplies, or the closest one to it. Local
// reviews have no source value, so they stay in the list of open questions.
const REQUIREMENT_FACTS: Readonly<Partial<Record<LookupClaimRequirementId, string>>> = {
  'authority-aware-availability': 'registration.statuses',
  'registry-rdap': 'registration.statuses',
  'registry-whois': 'registration.statuses',
  'registry-control-selection': 'registration.statuses',
  'dns-observation': 'dns.addresses',
  'page-identity-observation': 'http.final_origin',
  'http-observation': 'http.response_status',
  'tls-observation': 'tls.issuer',
};

// Labels in the registration comparison that name a displayed key fact.
const COMPARED_FACTS: Readonly<Record<string, string>> = {
  Registrar: 'registration.registrar',
  Created: 'registration.created',
  Expires: 'registration.expires',
  Statuses: 'registration.statuses',
  'Name servers': 'registration.nameservers',
};

/**
 * Places each open question beside the first displayed value it concerns, so
 * a question is never repeated. Its links lead to every source it still needs.
 * This reads the existing readiness and adds no judgement of its own.
 */
export function lookupKeyFactQuestions(
  readiness: LookupClaimReadiness, facts: readonly LookupKeyFact[], fast = false,
): ReadonlyMap<string, readonly LookupKeyFactQuestion[]> {
  const shown = new Set(facts.map(fact => fact.id));
  const questions = new Map<string, LookupKeyFactQuestion[]>();
  const place = (id: string | undefined, question: LookupKeyFactQuestion) => {
    if (!id || !shown.has(id)) return;
    const existing = questions.get(id);
    if (existing) existing.push(question); else questions.set(id, [question]);
  };
  for (const item of readiness.disagreements) {
    const compared = item.id.startsWith('whois-') ? 'WHOIS' : 'Registrar RDAP';
    place(COMPARED_FACTS[item.field], {
      id: item.id,
      question: `Why do Registry RDAP and ${compared} differ?`,
      sources: [{ label: 'Compare the sources', state: 'Conflicting results', href: '#registry' }],
    });
  }
  for (const item of lookupQuestionsNeedingEvidence(readiness)) {
    const needed = item.requirements.filter(requirement => {
      const fact = REQUIREMENT_FACTS[requirement.id];
      return fact !== undefined && shown.has(fact);
    });
    const first = needed[0];
    if (first) place(REQUIREMENT_FACTS[first.id], {
      id: item.id,
      question: item.question,
      sources: needed.map(requirement => ({
        label: requirement.label, state: requirementStateLabel(requirement, fast), href: requirement.href,
      })),
    });
  }
  return questions;
}
