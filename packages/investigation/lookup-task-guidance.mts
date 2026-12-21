export const LOOKUP_GUIDANCE_TASKS = Object.freeze([
  'general',
  'acquisition',
  'brand',
  'incident',
  'owned',
] as const);
export type LookupGuidanceTask = typeof LOOKUP_GUIDANCE_TASKS[number];
export type LookupGuidanceMode = 'fast' | 'deep' | 'review_retained';

export type LookupTaskGuidance = Readonly<{
  task: LookupGuidanceTask;
  label: string;
  recommendation: LookupGuidanceMode;
  reason: string;
  requestExplanation: string;
  limitation: string;
}>;

const GUIDANCE: Readonly<Record<LookupGuidanceTask, LookupTaskGuidance>> = Object.freeze({
  general: Object.freeze({
    task: 'general',
    label: 'General investigation',
    recommendation: 'fast',
    reason: 'Start with the registration record. Choose Deep if you also need to inspect the website or mail setup.',
    requestExplanation: 'Fast checks registration via RDAP. For domains, it may check DNS delegation if RDAP has no usable record. It skips WHOIS, website, TLS and optional intelligence checks.',
    limitation: 'An inconclusive result does not mean the domain is available.',
  }),
  brand: Object.freeze({
    task: 'brand',
    label: 'Brand review',
    recommendation: 'deep',
    reason: 'Compare the website, certificate and DNS records with the brand you know.',
    requestExplanation: 'Deep requests registry and registrar RDAP, WHOIS, DNS, HTTP, TLS and network information. Optional intelligence sources receive data only when separately selected.',
    limitation: 'Deep is broader, not complete or authoritative for every question. Missing and conflicting sources remain explicit.',
  }),
  acquisition: Object.freeze({
    task: 'acquisition',
    label: 'Acquisition review',
    recommendation: 'deep',
    reason: 'Check registration, website, DNS and certificate records before approaching a seller.',
    requestExplanation: 'Deep checks public records and the website. It does not contact a seller, value the domain or establish ownership.',
    limitation: 'The recommendation organises due diligence; it does not make an acquisition recommendation or guarantee completeness.',
  }),
  incident: Object.freeze({
    task: 'incident',
    label: 'Incident response',
    recommendation: 'deep',
    reason: 'Deep collects the web, DNS, TLS, registration, and network evidence needed to review an incident and choose a response route.',
    requestExplanation: 'Deep contacts the website and public sources. It does not send a report or test a published contact.',
    limitation: 'Collection supports review; it does not determine maliciousness or authorise a response.',
  }),
  owned: Object.freeze({
    task: 'owned',
    label: 'Owned-domain posture',
    recommendation: 'deep',
    reason: 'Deep collects the current registration, DNS, TLS, mail, and web observations needed for a source-by-source posture review.',
    requestExplanation: 'Deep checks the website and public records. When comparing with a saved result, check when each source answered and whether the answer was complete.',
    limitation: 'A changed or missing observation does not by itself establish compromise, remediation, or control.',
  }),
});

export const LOOKUP_TASK_VIEWS = Object.freeze(LOOKUP_GUIDANCE_TASKS.map((task) => Object.freeze({
  id: task,
  label: GUIDANCE[task].label,
})));

export function lookupTaskGuidance(task: unknown): LookupTaskGuidance {
  return typeof task === 'string' && LOOKUP_GUIDANCE_TASKS.includes(task as LookupGuidanceTask)
    ? GUIDANCE[task as LookupGuidanceTask]
    : GUIDANCE.general;
}
