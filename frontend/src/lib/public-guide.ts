import {
  LOOKUP_EVIDENCE_SCHEMA_VERSION,
  SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS,
  V1_PUBLIC_LOOKUP_EVIDENCE_SCHEMA_VERSION,
} from '../../../packages/contracts/lookup-evidence.mts';

export type PublicGuideStep = {
  id: string;
  label: string;
  href: string;
};

export type PublicGuideGoal = {
  id: string;
  scene: 'search' | 'message' | 'compare' | 'timeline';
  title: string;
  summary: string;
  requirements: string;
  example: { label: string; href: string };
  steps: readonly PublicGuideStep[];
};

/** One kind of material that a reader can start with, and its first useful step. */
export type PublicInputRoute = Readonly<{
  id: string;
  icon: 'lookup' | 'http' | 'inbox' | 'brand' | 'bulk' | 'case';
  name: string;
  /** What the step does with the input, and whether anything is sent. */
  boundary: string;
  href: string;
}>;

export type GuideEntry = {
  id: string;
  name: string;
  useWhen: string;
  input: string;
  result: string;
  next: string;
};

export type GuideDefinition = {
  term: string;
  definition: string;
};

export type GuideFaq = {
  question: string;
  answer: string;
};

export const publicGuideGoals: readonly PublicGuideGoal[] = Object.freeze([
  Object.freeze({
    id: 'inspect-one-domain',
    scene: 'search',
    title: 'Investigate a domain',
    summary: 'Check registration first, then review DNS, certificate and website context.',
    requirements: 'Console access and a domain to investigate. Choose collection explicitly in Lookup.',
    example: Object.freeze({ label: 'Fictional domain demo', href: '/demo' }),
    steps: Object.freeze([
      Object.freeze({ id: 'lookup', label: 'Lookup', href: '#tool-lookup' }),
      Object.freeze({ id: 'review-sources', label: 'Review sources', href: '#results' }),
      Object.freeze({ id: 'save-evidence', label: 'Save useful evidence', href: '#tool-cases' }),
    ]),
  }),
  Object.freeze({
    id: 'review-a-message',
    scene: 'message',
    title: 'Review a suspicious message',
    summary: 'Inspect possible phishing, supplied text or a message file locally. Compare displayed links with their destinations before choosing any lookup.',
    requirements: 'Console access and text or a selected file. Open Review a message, link or selected file in Lookup; review does not open its links.',
    example: Object.freeze({ label: 'Fictional message review', href: '/demo?practice=email-only#case-practice' }),
    steps: Object.freeze([
      Object.freeze({ id: 'supply', label: 'Supply material', href: '#tool-lookup-input' }),
      Object.freeze({ id: 'review', label: 'Review indicators', href: '#tool-lookup-result' }),
      Object.freeze({ id: 'retain', label: 'Retain selected evidence', href: '#tool-cases' }),
    ]),
  }),
  Object.freeze({
    id: 'find-brand-lookalikes',
    scene: 'compare',
    title: 'Examine a brand candidate',
    summary: 'For brand lookalikes, compare the candidate with the official identity, review its source and decide which evidence needs a closer look.',
    requirements: 'Console access, a brand profile and a candidate. Discover can help prepare a shortlist; similarity is a lead, not a verdict.',
    example: Object.freeze({ label: 'Fictional candidate demo', href: '/demo' }),
    steps: Object.freeze([
      Object.freeze({ id: 'brands', label: 'Brands', href: '#tool-brands' }),
      Object.freeze({ id: 'discover', label: 'Discover', href: '#tool-discover' }),
      Object.freeze({ id: 'bulk', label: 'Bulk', href: '#tool-bulk' }),
      Object.freeze({ id: 'lookup', label: 'Lookup', href: '#tool-lookup' }),
    ]),
  }),
  Object.freeze({
    id: 'track-important-findings',
    scene: 'timeline',
    title: 'Continue a saved case',
    summary: 'Reopen retained evidence, review changes and decide the next follow-up without losing the earlier record.',
    requirements: 'Console access and the browser or local-application filesystem workspace containing the case, or a compatible backup to import. Unlock first if the browser workspace is encrypted.',
    example: Object.freeze({ label: 'Fictional case practice', href: '/demo#case-practice' }),
    steps: Object.freeze([
      Object.freeze({ id: 'reopen', label: 'Reopen the case', href: '#tool-cases-input' }),
      Object.freeze({ id: 'review-changes', label: 'Review changes', href: '#tool-monitor-result' }),
      Object.freeze({ id: 'follow-up', label: 'Choose a follow-up', href: '#tool-monitor-next' }),
    ]),
  }),
]);

export const publicInputRoutes: readonly PublicInputRoute[] = Object.freeze([
  Object.freeze({ id: 'domain', icon: 'lookup', name: 'A domain name',
    boundary: 'Check registration and DNS. Review the plan before any request.',
    href: '#inspect-one-domain' }),
  Object.freeze({ id: 'link', icon: 'http', name: 'A suspicious link',
    boundary: 'Identify the destination without opening it. Nothing is sent.',
    href: '/link-inspector' }),
  Object.freeze({ id: 'message', icon: 'inbox', name: 'A message or file',
    boundary: 'Compare link text with destinations. Nothing is sent or opened.',
    href: '#review-a-message' }),
  Object.freeze({ id: 'brand', icon: 'brand', name: 'A brand lookalike',
    boundary: 'Compare with the official name. A similar name alone proves nothing.',
    href: '#find-brand-lookalikes' }),
  Object.freeze({ id: 'list', icon: 'bulk', name: 'A list of domains',
    boundary: 'Check limits and compare results. Requests begin only when you start the scan.',
    href: '#tool-bulk' }),
  Object.freeze({ id: 'case', icon: 'case', name: 'A saved Case',
    boundary: 'Continue from saved evidence. Opening a Case sends nothing.',
    href: '#track-important-findings' }),
]);

/** The Resources page also routes to saved changes and to a report that the reader submits. */
export const resourceGuideGoals: readonly PublicGuideGoal[] = Object.freeze([
  ...publicGuideGoals,
  Object.freeze({
    id: 'see-what-changed',
    scene: 'timeline',
    title: 'See what changed while you were away',
    summary: 'Find each change that still needs you, checks that could not finish, and review dates that have passed.',
    requirements: 'Console access and a watchlist with saved checks. Opening the inbox starts no check.',
    example: Object.freeze({ label: 'Fictional domain demo', href: '/demo' }),
    steps: Object.freeze([
      Object.freeze({ id: 'when-checked', label: 'Know when checks ran', href: '#question-when-do-monitoring-checks-run' }),
      Object.freeze({ id: 'read-changes', label: 'Read the review inbox', href: '#tool-monitor-result' }),
      Object.freeze({ id: 'mark-reviewed', label: 'Mark what you reviewed', href: '#question-what-does-mark-as-reviewed-cover' }),
    ]),
  }),
  Object.freeze({
    id: 'report-a-harmful-site',
    scene: 'message',
    title: 'Report a harmful site or request a takedown',
    summary: 'Check that the page is still live, keep the evidence and prepare an abuse report for the right provider. You send it yourself.',
    requirements: 'Console access and the exact address you want to report.',
    example: Object.freeze({ label: 'Fictional case practice', href: '/demo#case-practice' }),
    steps: Object.freeze([
      Object.freeze({ id: 'check-live', label: 'Check the exact address', href: '#question-how-do-i-check-whether-a-site-is-still-live' }),
      Object.freeze({ id: 'keep-evidence', label: 'Keep the evidence', href: '#tool-cases-result' }),
      Object.freeze({ id: 'reporting-guide', label: 'Follow the reporting guide', href: '/resources/reporting-and-takedown-guidance' }),
    ]),
  }),
]);

export const toolGuides: readonly GuideEntry[] = Object.freeze([
  Object.freeze({ id: 'lookup', name: 'Lookup', useWhen: 'You have one domain, IP address or ASN to investigate, or supplied material to review locally.', input: 'Enter a target and choose Fast or Deep, or open Review a message, link or selected file for offline intake. Optional security.txt and external intelligence sources run only when selected.', result: 'At a glance summarises source completeness and disagreements before the detailed evidence. Partial and unavailable sources remain visible.', next: 'Choose a Focus and retain useful facts. Reopen an acquisition review JSON to inspect earlier manual fields, then explicitly accept and reconfirm them against current evidence. Risk aids triage; Opportunity describes readiness, not price or availability.' }),
  Object.freeze({ id: 'brands', name: 'Brands', useWhen: 'You want a reviewed baseline for an official brand or owned domains.', input: 'Add official domains, product names, preferred domain endings, trusted infrastructure and any reviewed defensive-mail or domain-control context.', result: 'The browser-local profile supports candidate comparison, posture and owned-domain controls. Time-bounded keyword campaigns retain positive and negative literals, pause state, review windows and revision history.', next: 'Review the baseline, then select a campaign or manual selectors for an explicit candidate review. Saving a campaign does not query feeds, retain candidates or start monitoring.' }),
  Object.freeze({ id: 'discover', name: 'Discover', useWhen: 'You want possible lookalikes, names from public certificate logs or a registry-scoped nameserver search.', input: 'Choose a brand profile or enter a focused keyword. Select a preset or exact mutation families; the separate Nameservers action accepts one hostname and one registry suffix.', result: 'Every candidate keeps its source and limits. Internationalised names show both DNS-safe ASCII and readable Unicode forms.', next: 'Review the cues, then send a focused shortlist to Bulk.' }),
  Object.freeze({ id: 'bulk', name: 'Bulk', useWhen: 'You need to compare several candidate domains consistently.', input: 'Paste domains or accept a Discover shortlist. In Bulk or a Lookup list, put each HTTP(S) URL on its own line or quote its CSV field. Bulk scans only the registrable domain. Use Lookup for individual IP addresses and ASNs. A job accepts up to 500 Fast or 50 Deep targets, with explicit request pacing.', result: 'Bulk presents per-domain source states, Risk triage, relationships and two-domain comparison. Sort by creation date to put the newest registrations first; domains without a known date stay last. Bulk Deep is compact and does not contain every single-domain field.', next: 'Act on an explicit selection, or open the strongest and most uncertain leads in Lookup.' }),
  Object.freeze({ id: 'cases', name: 'Cases', useWhen: 'You want to retain evidence, document a decision or prepare a response.', input: 'Open a case from Lookup, Bulk or a domain entered on the Cases page. Import JSON restores retained cases.', result: 'Each case holds evidence, retained files, assessment, action history and closure review. Compare retained text or PNGs and declare source-linked registration boundaries without replacing earlier evidence.', next: 'Record a decision, print the case, or prepare a manually submitted response. For internal containment, select existing next-step assertions and linked pins, choose the audience and review the exact disclosure before export.' }),
  Object.freeze({ id: 'monitor', name: 'Review inbox', useWhen: 'You need to review a change, an evidence gap or a due follow-up.', input: 'Review Items come from retained cases, watchlists and other saved evidence.', result: 'The inbox groups work requiring review. Waiting on explains current evidence, provider, review-time and decision dependencies without hiding work from Needs action. Evidence gaps keep unavailable and partial sources visible. Monitoring has watchlists, timelines, certificates and custom rules. A watch reason can name conditions, such as a parked website or no mail server, and the domain comes back when one stops holding.', next: 'Open the underlying record to review evidence, record a decision or prepare a response. Collection, response submission and control changes remain separate actions.' }),
]);

export const referenceGuides: readonly (GuideEntry & { href: string })[] = Object.freeze([
  Object.freeze({ id: 'registry-support', href: '/coverage', name: 'Registry support', useWhen: 'You need to check how a domain ending or lookup field is handled.', input: 'Filter the field matrix by target type, or search for a domain ending.', result: 'The page compares Fast, Bulk Deep and single Deep collection, then lists tested WHOIS rules and known RDAP limits.', next: 'Use conditional and limited states as collection constraints. Official registry links open only when selected.' }),
]);

export const resultStates: readonly GuideDefinition[] = Object.freeze([
  Object.freeze({ term: 'Observed', definition: 'The named source returned usable evidence. Read the source label and collection time before interpreting it.' }),
  Object.freeze({ term: 'Partial', definition: 'Some usable evidence was collected, but a stated limit or failed step prevents a complete result.' }),
  Object.freeze({ term: 'Not found', definition: 'The named source authoritatively reported no matching record or file within its own scope. It does not establish overall absence or safety.' }),
  Object.freeze({ term: 'Skipped', definition: 'The selected mode or policy deliberately did not run this source. No negative conclusion should be drawn.' }),
  Object.freeze({ term: 'Disabled', definition: 'Deployment policy prevents this source from running. The state describes configuration, not the target.' }),
  Object.freeze({ term: 'Rate limited', definition: 'A source or hosted-operation budget temporarily refused the request. Retry guidance or source detail may be available.' }),
  Object.freeze({ term: 'Unsupported', definition: 'The source or operation is not available for this target. It is not a negative finding.' }),
  Object.freeze({ term: 'Unavailable', definition: 'A configured source could not be reached or used. Try again later or review the source detail.' }),
  Object.freeze({ term: 'Inconclusive', definition: 'The available evidence cannot support a reliable yes or no answer.' }),
]);

export { glossaryTerms } from './glossary.ts';

const lookupEvidenceVersionLabel = SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS.length > 1
  && SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS.every((version, index, versions) => index === 0 || version === versions[index - 1]! + 1)
  ? `${SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS[0]}–${SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS.at(-1)}`
  : SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS.join(', ');

export const guideFaqs: readonly GuideFaq[] = Object.freeze([
  Object.freeze({ question: 'Can I review a Lookup evidence export without scanning again?', answer: `Yes. Lookup validates and replays schemas ${lookupEvidenceVersionLabel} (current: ${LOOKUP_EVIDENCE_SCHEMA_VERSION}) locally without contacting the target. Older captures keep their original observation scope. Schema ${V1_PUBLIC_LOOKUP_EVIDENCE_SCHEMA_VERSION} may contain public contact fields, so review it before sharing.` }),
  Object.freeze({ question: 'Does WHOISleuth decide whether a domain is malicious?', answer: 'No. It organises observed evidence and provides an explainable Risk score for prioritisation. An analyst must review the sources and context.' }),
  Object.freeze({ question: 'Should I use Fast or Deep lookup?', answer: 'Use Fast for registration-first triage. Deep adds DNS, website, certificate and network context, including SOA, HTTPS service bindings, effective CAA and separately attributed PTR names where relevant.' }),
  Object.freeze({ question: 'Does a lookup contact the website?', answer: 'A Deep domain lookup can make bounded requests to public registration, DNS, homepage, favicon, certificate, and IP RDAP endpoints. security.txt and external intelligence sources run only when selected. Fast collection avoids website and certificate checks.' }),
  Object.freeze({ question: 'Does WHOISleuth scan for vulnerabilities?', answer: 'No. It interprets already-collected public evidence and can compare observed script indicators with a pinned advisory catalogue. It does not fetch those scripts, exploit the target or authenticate to it.' }),
  Object.freeze({ question: 'Can I review indicators without a lookup?', answer: 'Yes. Selected text, email bodies, calendar fields and extracted document text can yield source-linked literal IPs and labelled hashes. Plain text also offers phone candidates for deliberate selection, and you can compare a displayed destination with a separately supplied one. Source labels and times remain attributed declarations. Review the selected content before saving or sharing; none of these operations opens a link or contacts a target.' }),
  Object.freeze({ question: 'What if I discover a mistake after recording delivery?', answer: 'Prepare a correction or withdrawal request linked to that exact delivery and its retained packet receipt. Review the assertion, affected objects, evidence, recipient and authority again. The original record stays unchanged. A digest-only historical delivery cannot supply missing receipt details, and preparing a request does not record that it was sent or accepted.' }),
  Object.freeze({ question: 'Can I inspect retained evidence without collecting again?', answer: 'Yes. Use Inspect in Cases, Brand candidate review, Bulk or the Review inbox. When that button has keyboard focus, P opens its retained evidence; Enter and Space still work normally. Inspection does not select an action, change the record or request new evidence. Use the exact file or source reference when a short preview is not enough.' }),
  Object.freeze({ question: 'Can I keep frequently used destinations nearby?', answer: 'Open Favourites in this tab in console navigation. Add a selected case section, tool or reference page. These are exact links, not copies of evidence or saved preferences; they clear on reload, lock, sign-out or leaving the console. Missing cases are shown explicitly rather than replaced with another record.' }),
  Object.freeze({ question: 'Can I preview a different presentation without changing saved work?', answer: 'Preview Case covers in the case list to see the retained domain and review recording date. The Workspace marker menu adds a temporary colour beside the workspace name; it is not a protection or risk indicator. Both choices reset on reload. The fictional demo also offers a label-free decorative source-map cover, separate from its attributed evidence map; it is not an anonymised export.' }),
  Object.freeze({ question: 'Can I sketch a review before recording conclusions?', answer: 'Open Temporary Caseboard in a case’s Summary section. Arrange exact retained references and temporary questions, hypotheses or notes using Earlier and Later. Links describe your reasoning, not observed relationships or scheduled collection. References resolve current content and disclose changes or missing sources. Nothing enters the case, recovery drafts or exports; accepted closing or leaving discards the board.' }),
  Object.freeze({ question: 'How do I compare supplied text or images?', answer: 'In a case’s Retained files section, choose Compare retained text and select two UTF-8 files. The review finds shared runs of at least five words after NFC Unicode normalisation and lowercasing, with source locations. PNG comparison is separate. Each source keeps its own observation time, context and digest, and source columns stack when their pane is narrow. Review correspondence and source context; neither result establishes authorship, common control or infringement.' }),
  Object.freeze({ question: 'How do I continue a feed review?', answer: 'Open Retained editions and catch-up and start or resume explicitly. Each request reads a bounded page from the configured feed service, not candidate targets. Review source dates and gaps, select any candidates to retain, then advance. A campaign pause, expiry or later revision does not rewrite earlier candidate attribution.' }),
  Object.freeze({ question: 'What changes when I reopen an acquisition review?', answer: 'After validation and preview, Accept historical manual fields replaces only the decision, rationale and selected checklist fields. Historical evidence does not replace the current Lookup. Reconfirm those statements against current evidence before exporting a new review; keep the original packet for its original dates and provenance.' }),
  Object.freeze({ question: 'What if saved records exist but original files or workspace controls are unavailable?', answer: 'Use the missing-original checklist to identify file references without their bytes; a reference is not a recovered file. Dashboard Support diagnostics reports browser capabilities, including Web Locks. Named workspaces require IndexedDB and Web Locks. Do not clear site data to repair a missing capability; preserve an existing backup and review the limitation first.' }),
  Object.freeze({ question: 'When do monitoring checks run?', answer: 'Browser watchlists are checked while the console is open. Local monitoring from the CLI runs a cycle each time you start it. Hosted monitoring runs only where the deployment has set it up, and uses Fast checks, so it cannot report website or mail changes. A failed or missed check is shown as a gap, not as no change.' }),
  Object.freeze({ question: 'How much monitoring history is kept?', answer: 'A browser watchlist is limited to its last 12 checks, and hosted and local monitoring to the last 6. A change that still needs review is kept separately until you mark it as reviewed or remove its domain or list. When space runs short, a change can lose its detail but keeps its domain, fields, times and count, and says so. Changes that left the history of an older version cannot be recovered.' }),
  Object.freeze({ question: 'What does Mark as reviewed cover?', answer: 'Only the changes on screen, for that domain and Brand. A later change comes back for review, even if it returns to an earlier value. A hosted watchlist has one shared review for everyone signed in to that deployment. Exporting a list or receiving a notification does not mark anything as reviewed.' }),
  Object.freeze({ question: 'Can I review the same change on several domains together?', answer: 'Yes. When domains in a watchlist changed in the same way at the same check, Shared changes opens them in one comparison with the domains that differ and those that could not be compared. You still record a decision for each domain and Brand. Domains that share only a changed field are shown as a lead, not a shared value.' }),
  Object.freeze({ question: 'How do I check that a planned DNS change happened as intended?', answer: 'Add an approved change window to the Brand Profile, then open Compare a planned change in Brands and choose the rehearsal for that domain. Changes that match the plan, differ from it or fall outside it stay separate, as do checks that cannot be compared. A date inside the window approves nothing, and every waiting change stays in Monitor.' }),
  Object.freeze({ question: 'Can I compare several reported messages?', answer: 'Yes. In Lookup, open Review supplied material and choose Compare a set of reported messages. It lines up displayed names, addresses in extracted text, links and QR codes across 2 to 12 files on your device. Identical files count once as support. No address is opened and nothing is saved.' }),
  Object.freeze({ question: 'Which deliveries does a mistake affect?', answer: 'In a case’s Assessment section, open Trace the impact of a correction and choose the claim. It shows the linked evidence, decisions that cite the same evidence, and each recorded delivery. Select the packet you kept to check whether it contained that evidence; without it, the answer stays unknown. The correction form selects the delivery. Enter the original wording from that packet. Nothing is sent or closed.' }),
  Object.freeze({ question: 'Why does a Case show a different date from Bulk?', answer: 'In the Case’s History section, open Explain a registration date, registrar or nameserver difference. It shows which publication supplied each copy’s value, what it passed over, and whether the time is an observation or a receipt. When a format did not record the reason, the comparison says so. The CLI does the same with timeline --field.' }),
  Object.freeze({ question: 'Can I plan rechecks without repeating Lookups?', answer: 'Yes. In Cases, open Plan missing rechecks. Saved originals that can answer a due question are matched first. The rest become a short list of Lookups without duplicates, each with its scope, limits and the questions it could inform. Opening the plan sends nothing.' }),
  Object.freeze({ question: 'How do I check whether a site is still live?', answer: 'Run a new Deep lookup. It checks the homepage unless you paste the exact address and choose Collect the selected URL instead of the homepage, which sends the path and query to the application server and website. Compare results only for the same address and website scope. A watchlist check never requests a particular page, and hosted monitoring collects no website evidence. One failed request can be blocking, location or a short outage, not removal. Saved evidence shows only its recorded time.' }),
  Object.freeze({ question: 'How do I keep track of a renewal?', answer: 'Add the domain to a watchlist to see a change in its expiry date, and record a planned renewal review on its Brand. WHOISleuth does not renew a domain or certificate. Confirm the renewal with the registrar or certificate provider.' }),
  Object.freeze({ question: 'Where are cases and watchlists saved?', answer: 'By default, cases and watchlists are plaintext records in this browser profile. Encrypted browser workspaces are optional. The local application instead uses a selected filesystem folder. Workspace archives provide backup and transfer; hosted monitoring is separate.' }),
  Object.freeze({ question: 'Can another person using the shared login see my saved browser work?', answer: 'Browser-local cases, profiles, and watchlists remain in the browser profile where they were saved. If optional hosted monitoring is configured, its encrypted compact watchlist is deployment-wide and available to signed-in users.' }),
  Object.freeze({ question: 'How do I export or delete saved work?', answer: 'Cases exports case records and response packets; Dashboard exports workspace archives. Delete saved records in the relevant tool. Clearing site data removes browser workspaces, not a local application’s filesystem workspace or downloaded files. Stop every application instance using a filesystem workspace before moving or deleting its folder.' }),
]);

export const commonMistakes: readonly string[] = Object.freeze([
  'Treating a missing or failed source as proof that evidence does not exist.',
  'Treating the Risk score as a malicious or safe verdict.',
  'Assuming shared nameservers, IP addresses, certificates or favicons prove common ownership.',
  'Reading a Certificate Transparency timestamp as the date a website became active.',
  'Confusing a registrar contact with the registrant or current website operator.',
]);
