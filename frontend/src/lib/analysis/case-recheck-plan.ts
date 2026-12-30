import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import { casePinHasCompleteObservation } from '../../../../packages/cases/case-evidence-quality.mts';
import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
import { caseRecheckComparisonBlockers, caseRecheckComparisonWarnings } from '../../../../packages/cases/case-recheck-model.mts';
import type { CaseEvidencePin } from '../../../../packages/cases/case-response-records.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import type { RecheckPlanQuestion } from './case-recheck-questions.ts';
import { retainedRecheckBaseline, retainedRecheckCandidate, type RetainedRecheckRead } from './case-recheck-retained-evidence.ts';

/** One reading of the plan. A larger selection is refused as a whole, so nothing is left out without a word. */
export const MAX_RECHECK_PLAN_QUESTIONS = 50;
export const MAX_RECHECK_PLAN_ORIGINALS = 100;

/** The same bytes are read once, even when several Cases refer to them. */
export const originalIdentity = (item: Pick<CaseAttachment, 'digestSha256' | 'byteLength'>) => `${item.digestSha256}:${item.byteLength}`;

/** The originals worth reading: those of a Case with a selected question that a retained Registration or DNS value could answer. */
export function recheckPlanOriginals(questions: readonly RecheckPlanQuestion[]): readonly CaseAttachment[] {
  const readable = questions.filter(question => retainedRecheckBaseline(question.context, question.pins).state === 'ready');
  return [...new Map(readable.flatMap(question => question.originals.map(item => [originalIdentity(item), item] as const))).values()];
}

export type RecheckMatch = Readonly<{
  kind: 'original' | 'pin';
  name: string;
  label: string;
  source: string;
  hostname: string;
  observedAt: string;
  /** Observed before the check fell due. The analyst decides whether that is recent enough. */
  beforeDue: boolean;
}>;
export type RecheckMatches = Readonly<{ matches: readonly RecheckMatch[]; rejected: readonly Readonly<{ name: string; reasons: readonly string[] }>[] }>;

const NOT_AFTER_ANSWER = 'It was observed no later than the last recorded answer, so it cannot answer the check that is due.';
const CONDITIONS: ReadonlySet<string> = new Set(['different_conditions', 'unconfirmed_conditions']);

/**
 * What the Case already holds for one question, judged by the rules that a recheck itself applies: the same field, source
 * and exact scope, a complete observation and a later measured time. Conditions stay with the analyst.
 */
export function matchRecheckQuestion(question: RecheckPlanQuestion, reads: ReadonlyMap<string, RetainedRecheckRead>, now: string): RecheckMatches {
  const { context, pins } = question, matches: RecheckMatch[] = [], rejected: { name: string; reasons: readonly string[] }[] = [];
  const accept = (match: Omit<RecheckMatch, 'beforeDue'>) => {
    if (question.answeredAt && Date.parse(match.observedAt) <= Date.parse(question.answeredAt)) rejected.push({ name: match.name, reasons: [NOT_AFTER_ANSWER] });
    else matches.push({ ...match, beforeDue: Boolean(question.dueAt) && Date.parse(match.observedAt) < Date.parse(question.dueAt!) });
  };
  const baseline = context.responseObject ? undefined : pins.find(pin => pin.id === context.baselinePinId);
  if (baseline?.field && baseline.observationHostname === context.targetHostname && casePinHasCompleteObservation(baseline)) for (const pin of pins) {
    if (pin.id === baseline.id || pin.field !== baseline.field) continue;
    const comparable = { ...context, conditionsMatch: 'comparable' as const }, observedAt = normalizeExplicitIsoTimestamp(pin.observedAt);
    if (caseRecheckComparisonBlockers(comparable, pins, pin).some(reason => !CONDITIONS.has(reason)) || !observedAt || Date.parse(observedAt) > Date.parse(now)) {
      const reasons = caseRecheckComparisonWarnings(comparable, pins, pin);
      rejected.push({ name: `Pin: ${pin.label}`, reasons: reasons.length ? reasons : ['Its observation time is later than now.'] });
    } else accept({ kind: 'pin', name: `Pin: ${pin.label}`, label: pin.label, source: pin.source, hostname: pin.observationHostname!, observedAt });
  }
  if (retainedRecheckBaseline(context, pins).state === 'ready') for (const original of question.originals) {
    const read = reads.get(originalIdentity(original));
    if (!read) continue;
    const candidate = retainedRecheckCandidate({ ...context }, pins, read, now), observedAt = normalizeExplicitIsoTimestamp(candidate.fact?.observedAt);
    if (candidate.eligible && candidate.fact && observedAt) {
      accept({ kind: 'original', name: original.fileName, label: candidate.fact.label, source: candidate.fact.source, hostname: candidate.fact.observationHostname!, observedAt });
    } else rejected.push({ name: original.fileName, reasons: candidate.reasons });
  }
  matches.sort((left, right) => Date.parse(right.observedAt) - Date.parse(left.observedAt));
  return { matches, rejected };
}

type Need = Readonly<{ sourceId: string; label: string; mode: 'fast' | 'deep'; scope: 'registration' | 'host'; securityTxt?: true }>;
/** The Lookup source that publishes each kind of structured baseline. Another source's value cannot answer the question. */
function collectionNeed(pin: CaseEvidencePin): Need | null {
  if (pin.category === 'registration') {
    if (pin.source === 'Registry RDAP') return { sourceId: 'rdap', label: 'Registry RDAP', mode: 'fast', scope: 'registration' };
    if (pin.source === 'WHOIS') return { sourceId: 'whois', label: 'WHOIS', mode: 'deep', scope: 'registration' };
    return null;
  }
  if (pin.category === 'dns' && pin.source === 'DNS') return { sourceId: 'dns_intelligence', label: 'DNS', mode: 'deep', scope: 'host' };
  if (pin.category === 'tls') return { sourceId: 'tls_intelligence', label: 'TLS', mode: 'deep', scope: 'host' };
  if (pin.category === 'http' || pin.category === 'page_identity') return { sourceId: 'website_probe', label: 'Website', mode: 'deep', scope: 'host' };
  if (pin.category === 'network') return { sourceId: 'network_context', label: 'Observed endpoint network context', mode: 'deep', scope: 'host' };
  if (pin.category === 'disclosure' && pin.source === 'security.txt') return { sourceId: 'security_txt', label: 'security.txt', mode: 'deep', scope: 'host', securityTxt: true };
  return null;
}

export type RecheckCollectionNeed = Readonly<{ question: RecheckPlanQuestion; sourceId: string; sourceLabel: string; field: string; hostname: string; notes: readonly string[] }>;
export type RecheckCollectionAction = Readonly<{
  key: string;
  target: string;
  mode: 'fast' | 'deep';
  securityTxt: boolean;
  needs: readonly RecheckCollectionNeed[];
}>;
export type RecheckPlan = Readonly<{
  held: readonly Readonly<{ question: RecheckPlanQuestion; matches: readonly RecheckMatch[] }>[];
  actions: readonly RecheckCollectionAction[];
  manual: readonly Readonly<{ question: RecheckPlanQuestion; reason: string }>[];
  rejected: ReadonlyMap<string, RecheckMatches['rejected']>;
}>;

const WHOIS_NOTE = 'Lookup shows Registry RDAP first. If Registry RDAP also publishes this field, the saved fact names it and cannot answer a question about WHOIS.';

/**
 * A preview of the Lookups that are still needed. One Lookup per hostname covers every question it could inform, and each
 * question stays its own row. Nothing here approves, starts or schedules a request.
 */
export function buildRecheckPlan(questions: readonly RecheckPlanQuestion[], results: ReadonlyMap<string, RecheckMatches>, recollect: ReadonlySet<string> = new Set()): RecheckPlan {
  const held: { question: RecheckPlanQuestion; matches: readonly RecheckMatch[] }[] = [], manual: { question: RecheckPlanQuestion; reason: string }[] = [];
  const wanted: (RecheckCollectionNeed & Need)[] = [], rejected = new Map<string, RecheckMatches['rejected']>();
  for (const question of questions) {
    const result = results.get(question.key) ?? { matches: [], rejected: [] };
    if (result.rejected.length) rejected.set(question.key, result.rejected);
    if (result.matches.length && !recollect.has(question.key)) { held.push({ question, matches: result.matches }); continue; }
    const { context } = question, pin = question.pins.find(item => item.id === context.baselinePinId);
    const need = pin?.field && !context.responseObject ? collectionNeed(pin) : null;
    const reason = context.responseObject ? 'It concerns an exact object. A hostname Lookup cannot answer it.'
      : !pin ? 'It has no baseline evidence, so no source can be matched to it.'
      : !need ? 'Its baseline is not a structured value from one Lookup source.'
      : !casePinHasCompleteObservation(pin) ? 'The baseline is not a complete source observation.'
      : !normalizeExplicitIsoTimestamp(pin.observedAt) ? 'Its baseline has no measured observation time, so a later observation cannot be shown.'
      : pin.observationHostname !== context.targetHostname ? 'Its baseline is not scoped to the hostname that the question asks about.' : null;
    if (reason || !need || !pin) { manual.push({ question, reason: reason ?? '' }); continue; }
    wanted.push({ ...need, question, sourceLabel: need.label, field: pin.label, hostname: context.targetHostname, notes: need.sourceId === 'whois' ? [WHOIS_NOTE] : [] });
  }
  // A Deep Lookup of a hostname also reads the registration of the domain above it, so that domain needs no Lookup of its own.
  const deep = new Set(wanted.filter(need => need.scope === 'host').map(need => need.hostname));
  const registrationTargets = new Map<string, string>();
  for (const hostname of [...deep].sort()) {
    const domain = canonicalRegistrableDomain(hostname);
    if (domain && !registrationTargets.has(domain)) registrationTargets.set(domain, hostname);
  }
  const targetFor = (need: typeof wanted[number]) => need.scope === 'host' || deep.has(need.hostname) ? need.hostname
    : registrationTargets.get(need.hostname) ?? need.hostname;
  const groups = new Map<string, typeof wanted>();
  for (const need of wanted) { const target = targetFor(need); groups.set(target, [...groups.get(target) ?? [], need]); }
  const actions = [...groups].map(([target, needs]): RecheckCollectionAction => {
    const mode = needs.some(need => need.mode === 'deep') ? 'deep' : 'fast';
    return { key: `${mode}:${target}`, target, mode, securityTxt: needs.some(need => need.securityTxt),
      needs: needs.map(({ question, sourceId, sourceLabel, field, hostname, notes }) => ({ question, sourceId, sourceLabel, field, hostname, notes })) };
  });
  return { held, actions, manual, rejected };
}

/** Opens Lookup with the target filled in. The request starts only from its own button. */
export function recheckLookupHref(action: RecheckCollectionAction): string {
  const cases = new Set(action.needs.map(need => need.question.caseId)), params = new URLSearchParams({ q: action.target, depth: action.mode });
  // A Lookup returns to one Case. With several, the analyst chooses where to save it.
  if (cases.size === 1) params.set('case', [...cases][0]!);
  return `/lookup?${params}#query`;
}
/** The matching offline plan: it lists the same request without sending it. */
export const recheckPlanCommand = (action: RecheckCollectionAction) => `whoisleuth lookup ${action.target} --${action.mode} --plan`;
