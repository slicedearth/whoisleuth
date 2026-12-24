import type { PublicExampleId } from '../generated/public-examples.ts';

/** Each cue is an excerpt from the generated text or, for a package, its safe summary. */
export const publicExampleReadings = {
  'lookup-preflight': {
    cue: 'Network requests made: no',
    meaning: 'The Deep Lookup is still a plan. Each disclosure names what a source would receive.',
    next: 'Check the target and each destination before collecting. The plan tells you nothing about registration yet.',
  },
  'offline-route-review': {
    cue: 'State  not found',
    meaning: 'The supplied set contains no authorisation covering the route. This example starts with an empty set.',
    next: 'Check the source and age of the supplied records. This result cannot establish who owns the route or whether it is currently announced.',
  },
  'workflow-plan': {
    cue: 'Work planned: 0 networked steps; 3 offline steps.',
    meaning: 'The plan describes verification, packaging and a sharing review. None of these steps has run.',
    next: 'Choose the files and check their contents before sharing. A successful review would not send the package.',
  },
  'case-handoff': {
    cue: '"disposition": "unreviewed"',
    meaning: 'The public copy contains one fictional Case. No one has recorded a conclusion in it.',
    next: 'Check what the public copy leaves out. Its digest can help check file integrity, not the truth of a claim.',
  },
  'case-pin-input': {
    cue: '"completeness": "partial"',
    meaning: 'One supplied capture shows a password form on one page. It does not show that anyone submitted a password.',
    next: 'Keep the source, time and limits with the observation. Replace the fictional details with your own before using this input.',
  },
  'case-assess-input': {
    cue: '"disposition": "suspicious"',
    meaning: 'This is an analyst’s assessment. One account describes a password form, while another reports seeing none.',
    next: 'Compare the page paths and viewing conditions before resolving the difference. Keep both accounts.',
  },
  'case-recheck-input': {
    cue: '"state": "unavailable"',
    meaning: 'The later capture did not finish. There is no new page content to compare.',
    next: 'Keep the original observation. A failed check cannot confirm that anyone removed the page.',
  },
  'claim-check-package': {
    cue: 'Expected outcome: Reproduced from this copy.',
    meaning: 'The two mail server names in the Case match the retained MX records in the supplied Lookup.',
    next: 'Compare the claim with the included original. The match describes this copy, not today’s DNS. The ZIP summary shows text only.',
  },
  'saved-lookup-earlier': {
    cue: '192.0.2.10',
    meaning: 'This is the IPv4 address in the earlier DNS observation for example.test. WHOIS was skipped.',
    next: 'Use this file as a baseline. Compare the same record type and hostname in the later Lookup.',
  },
  'saved-lookup-later': {
    cue: '192.0.2.22',
    meaning: 'The later DNS observation has a different IPv4 address. The IPv6 address is the same in both copies.',
    next: 'Record the two observation times. The address difference alone does not show that the operator changed.',
  },
} as const satisfies Record<PublicExampleId, { cue: string; meaning: string; next: string }>;

/** Locate the exact excerpt without re-serialising JSON or modifying copy/download text.
 * The public Case and a nested copy both include disposition. Match the outer
 * field with its preceding line; never pick an arbitrary occurrence on drift. */
export function locateExampleCue(id: PublicExampleId, content: string) {
  const { cue } = publicExampleReadings[id];
  const lead = id === 'case-handoff' ? '\n      "status": "new",\n      ' : '';
  const phrase = lead + cue;
  const match = content.indexOf(phrase);
  if (match < 0 || match !== content.lastIndexOf(phrase)) return null;
  const start = match + lead.length;
  const end = start + cue.length;
  const lines = content.slice(0, start).split('\n');
  const line = lines.length;
  const before = lines.slice(-2).join('\n').slice(-160);
  const after = content.slice(end, end + 160).split('\n', 2).join('\n');
  return { start, end, line, before, after };
}
