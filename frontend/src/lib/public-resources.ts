import {
  PUBLIC_RESOURCE_SLUGS,
  type PublicResourceSlug,
} from '../../../lib/public-resource-routes.mts';
import { PLATFORM_REPORTING_RESOURCE_REFERENCES } from '../../../packages/cases/platform-reporting-routes.mts';

export type PublicResourceSection = Readonly<{
  title: string;
  body: string;
  exercise?: Readonly<{ question: string; answer: string }>;
}>;

export type PublicResourceEvidence = Readonly<{
  source: string;
  usefulFor: string;
  limitation: string;
}>;

export type PublicResourceReference = Readonly<{
  label: string;
  href: string;
  description: string;
}>;

export type PublicResource = Readonly<{
  slug: PublicResourceSlug;
  shortTitle: string;
  title: string;
  seoTitle: string;
  description: string;
  eyebrow: string;
  summary: readonly string[];
  steps: readonly PublicResourceSection[];
  evidence: readonly PublicResourceEvidence[];
  questions: readonly string[];
  references: readonly PublicResourceReference[];
  referencesTitle?: string;
  referencesIntroduction?: string;
  demoHref: string;
  demoLabel: string;
  guideHref: string;
  guideLabel: string;
  repositoryDoc: string;
}>;

export const PUBLIC_RESOURCES: readonly PublicResource[] = Object.freeze([
  Object.freeze({
    slug: 'open-source-domain-intelligence',
    shortTitle: 'Domain investigation evidence',
    title: 'Domain investigation evidence',
    seoTitle: 'Open-source domain intelligence',
    description: 'See how WHOISleuth combines WHOIS, RDAP, DNS, certificates, website and network evidence while keeping every source and limitation visible.',
    eyebrow: 'Domain investigation',
    summary: Object.freeze([
      'Start with a question, then review the sources that can answer it.',
    ]),
    steps: Object.freeze([
      Object.freeze({
        title: 'Start with the question',
        body: 'Decide whether you are checking existence, identity, infrastructure, acquisition signals, brand similarity, or a material change. The question determines whether a Fast or Deep collection is proportionate.',
        exercise: Object.freeze({
          question: 'You only need to check registration for shop.example. Where would you start?',
          answer: 'Start with Fast. Look for an authoritative registration answer before considering broader collection.',
        }),
      }),
      Object.freeze({ title: 'Collect within explicit bounds', body: 'Requests, redirects, response bytes, source counts, timeouts and concurrency are capped. Optional providers remain off unless configured and selected.' }),
      Object.freeze({ title: 'Retain only reviewed evidence', body: 'Cases, website snapshots, watchlists and relationship observations are browser-local by default. Analysts choose what to save and what to export.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Registry RDAP and WHOIS', usefulFor: 'Authoritative registration status, dates, registrar and lifecycle controls.', limitation: 'Publication can be redacted, delayed or inconsistent. A missing source does not establish availability.' }),
      Object.freeze({ source: 'DNS, TLS and HTTP', usefulFor: 'Current service publication, certificates, redirects and page context. Positive authoritative DNS delegation can support registered status when registry publication is inconclusive.', limitation: 'Shared infrastructure and one response do not establish ownership or intent.' }),
      Object.freeze({ source: 'Analyst review', usefulFor: 'Separating facts, hypotheses, unknowns, decisions and next actions.', limitation: 'A review record does not turn incomplete evidence into a verified conclusion.' }),
    ]),
    questions: Object.freeze([
      'Which source is authoritative for the question being asked?',
      'Which checks were skipped, unavailable, partial or truncated?',
      'What can be saved without retaining raw or unnecessary personal data?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'IETF RFC 9082: RDAP query format', href: 'https://www.rfc-editor.org/rfc/rfc9082', description: 'Defines RDAP query paths and bootstrap-based request patterns.' }),
      Object.freeze({ label: 'IETF RFC 9083: RDAP response format', href: 'https://www.rfc-editor.org/rfc/rfc9083', description: 'Defines structured RDAP objects, events, notices and links.' }),
      Object.freeze({ label: 'IANA RDAP DNS bootstrap registry', href: 'https://www.iana.org/assignments/rdap-dns/rdap-dns.xhtml', description: 'Maps DNS zones to their authoritative RDAP services.' }),
    ]),
    demoHref: '/demo',
    demoLabel: 'See the evidence map',
    guideHref: '/resources#results',
    guideLabel: 'Learn how to read result states',
    repositoryDoc: 'docs/architecture.md',
  }),
  Object.freeze({
    slug: 'rdap-vs-whois',
    shortTitle: 'RDAP versus WHOIS',
    title: 'RDAP versus WHOIS',
    seoTitle: 'RDAP vs WHOIS: why sources disagree',
    description: 'Understand the different formats, authorities and failure modes of RDAP and WHOIS, and how to review conflicts without losing provenance.',
    eyebrow: 'Registration evidence',
    summary: Object.freeze([
      'Compare structured RDAP and text WHOIS records using their authority, collection time and redaction policy. WHOISleuth retains the source and query path for each normalised field, including disagreements.',
    ]),
    steps: Object.freeze([
      Object.freeze({
        title: 'Identify authority',
        body: 'Registry evidence controls domain-existence decisions. Registrar publication can enrich the record, while IANA accreditation and ICANN compliance notices remain separately dated provider context rather than evidence about the domain.',
        exercise: Object.freeze({
          question: 'The registry shows a registration record for shop.example. A registrar lookup times out. Is registration unknown?',
          answer: 'The registry record supports registration at the time of the check. The timeout says nothing about the registrar’s record.',
        }),
      }),
      Object.freeze({ title: 'Compare normalised fields', body: 'Review status values, lifecycle dates, registrar identity and nameservers with their source labels. In case domain history, a registration-lifecycle boundary can link an analyst declaration to retained snapshot or pin IDs. Use it to reassess earlier decisions, not to infer ownership or delete history.' }),
      Object.freeze({ title: 'Explain the conflict', body: 'Check collection time, redaction, referral path, source completeness and parsing limitations before treating different values as a material change.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Registry RDAP', usefulFor: 'Structured authoritative registration evidence where supported.', limitation: 'Some registries limit access, omit fields or use extensions.' }),
      Object.freeze({ source: 'Registry WHOIS', usefulFor: 'Registry text publication and referral context.', limitation: 'Formats and query rules vary by domain ending and can change without notice.' }),
      Object.freeze({ source: 'Registrar publication and standing', usefulFor: 'Additional registration context plus separately attributed IANA accreditation and current-year ICANN notices.', limitation: 'It cannot decide registry existence or domain intent, and checked-in official-source context can become stale.' }),
    ]),
    questions: Object.freeze([
      'Did both sources answer for the same canonical domain?',
      'Were both responses complete and collected at comparable times?',
      'Does the difference affect the investigation question, or only presentation?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'IETF RFC 3912: WHOIS protocol', href: 'https://www.rfc-editor.org/rfc/rfc3912', description: 'Defines the text-based WHOIS query and response protocol.' }),
      Object.freeze({ label: 'IETF RFC 9083: RDAP response format', href: 'https://www.rfc-editor.org/rfc/rfc9083', description: 'Defines RDAP response objects and their common metadata.' }),
      Object.freeze({ label: 'ICANN contractual-compliance notices', href: 'https://www.icann.org/compliance/notices', description: 'Publishes breach, suspension, termination and non-renewal notices.' }),
    ]),
    demoHref: '/demo',
    demoLabel: 'Inspect fictional registration evidence',
    guideHref: '/resources#glossary',
    guideLabel: 'Review registry terminology',
    repositoryDoc: 'docs/registry-data-contract.md',
  }),
  Object.freeze({
    slug: 'lookalike-domain-checker',
    shortTitle: 'Lookalike domain review',
    title: 'Review lookalike domains',
    seoTitle: 'Lookalike domain checker and review guide',
    description: 'Generate bounded typo, homoglyph and impersonation candidates, add certificate-log observations, and review the strongest leads with explainable evidence.',
    eyebrow: 'Brand protection',
    summary: Object.freeze([
      'Generate candidates from a brand profile, then review registration, certificate and website evidence. Each candidate keeps its mutation family or discovery source. Similar spelling is a lead, not proof of abuse.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Define the protected identity', body: 'Create a browser-local brand profile with official domains, product terms, trusted partners and preferred domain endings.' }),
      Object.freeze({
        title: 'Choose which names to include',
        body: 'Use Discover for spelling variations. For exact text, open Brands → Time-bounded keyword campaign. Include “shop” and exclude “support”: shop-login.example qualifies, but shop-support.example does not. One included term is enough; any excluded term rules the name out. Matching uses ASCII or punycode text.',
        exercise: Object.freeze({
          question: 'Include “shop” and exclude “help”. Which name qualifies: shop-help.example or shop-account.example?',
          answer: 'Only shop-account.example qualifies. An excluded term rules out the first name even though it also contains “shop”.',
        }),
      }),
      Object.freeze({ title: 'Preview the list before saving', body: 'Set the start and stop times. The campaign stops matching at the end time. Preview your settings, then save or pause. Open Retained editions and catch-up to request the feed, not the candidate sites. Check for missing dates and choose which names to keep. Earlier matches keep the settings used at the time.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Local mutation generator', usefulFor: 'Transparent typo, homoglyph and brand-term coverage.', limitation: 'Candidate generation is not evidence that a domain exists or is harmful.' }),
      Object.freeze({ source: 'Certificate Transparency', usefulFor: 'Publicly logged certificate names and first or last observation context.', limitation: 'A logged certificate does not prove website activity, ownership or maliciousness.' }),
      Object.freeze({ source: 'Deep Lookup', usefulFor: 'Registration, mail, TLS, page identity and network review.', limitation: 'Unavailable or shared evidence must remain inconclusive.' }),
    ]),
    questions: Object.freeze([
      'Which mutation or observed source produced this candidate?',
      'Is the domain registered, active, mail-capable or only similar in spelling?',
      'Does page or infrastructure evidence match a reviewed official baseline?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'Unicode Technical Standard #39', href: 'https://www.unicode.org/reports/tr39/', description: 'Defines security mechanisms for confusable and mixed-script identifiers.' }),
      Object.freeze({ label: 'IETF RFC 5890: IDNA definitions', href: 'https://www.rfc-editor.org/rfc/rfc5890', description: 'Defines internationalised domain-name terminology and label forms.' }),
      Object.freeze({ label: 'IETF RFC 5891: IDNA protocol', href: 'https://www.rfc-editor.org/rfc/rfc5891', description: 'Defines how internationalised labels are prepared and registered.' }),
      Object.freeze({
        label: 'ASIC Professional Registers Search',
        href: 'https://www.asic.gov.au/online-services/search-asic-registers/professional-registers-search',
        description: 'Look up the Australian financial services licensee and compare the suspected domain with the addresses under “Principal website” and “Websites”. A matching licence number alone does not establish legitimacy. Not all sites are listed, so a missing or different address does not prove fraud.',
      }),
    ]),
    demoHref: '/demo',
    demoLabel: 'Try the brand example',
    guideHref: '/resources#tool-discover',
    guideLabel: 'Read about Discover',
    repositoryDoc: 'docs/idn-confusables.md',
  }),
  Object.freeze({
    slug: 'certificate-transparency-brand-protection',
    shortTitle: 'Certificate transparency',
    title: 'Certificate Transparency for brand review',
    seoTitle: 'Certificate Transparency for brand protection',
    description: 'Learn what public certificate logs can reveal about domain names, and why certificate observations need registration and website context.',
    eyebrow: 'Certificate evidence',
    summary: Object.freeze([
      'Find brand-related hostnames in public certificate logs and compare them with saved TLS observations. A log entry records a certificate or precertificate, not current deployment or control of a website.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Search reviewed terms', body: 'Use a bounded brand or domain query and retain the log source plus first and last observation context.' }),
      Object.freeze({ title: 'Normalise certificate names', body: 'Remove invalid, wildcard-only and out-of-scope names before comparing exact canonical hostnames.' }),
      Object.freeze({
        title: 'Pivot deliberately',
        body: 'Open selected names in Lookup, compare the observed leaf certificate or public key, and keep provider and deployment observations separately attributed.',
        exercise: Object.freeze({
          question: 'A certificate log lists mail.example. Does that show a mail service is running?',
          answer: 'No. The log records the certificate, not deployment or whether any server responded. Keep this as a lead.',
        }),
      }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Public CT logs', usefulFor: 'Finding certificate names and observation timing.', limitation: 'Coverage and ingestion timing vary, and log entries are not current service checks.' }),
      Object.freeze({ source: 'Observed TLS handshake', usefulFor: 'Reviewing the leaf certificate currently presented to one bounded connection.', limitation: 'The endpoint can be shared, proxied or different from the historical log entry.' }),
      Object.freeze({ source: 'Browser-local certificate inventory', usefulFor: 'Comparing explicitly saved Deep observations across domains.', limitation: 'It is deployment-observed history, not comprehensive internet-wide certificate history.' }),
    ]),
    questions: Object.freeze([
      'Was the name found in a log or observed on a live TLS connection?',
      'Are the certificate fingerprint, public key and hostname coverage comparable?',
      'Could a shared certificate, platform or edge explain the relationship?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'IETF RFC 9162: Certificate Transparency', href: 'https://www.rfc-editor.org/rfc/rfc9162', description: 'Defines the newer version of the Certificate Transparency log protocol.' }),
      Object.freeze({ label: 'Certificate Transparency project', href: 'https://certificate.transparency.dev/', description: 'Explains the public-log ecosystem and its operational model.' }),
    ]),
    demoHref: '/demo',
    demoLabel: 'Review fictional TLS evidence',
    guideHref: '/resources#glossary',
    guideLabel: 'Open the evidence glossary',
    repositoryDoc: 'docs/application-guide.md',
  }),
  Object.freeze({
    slug: 'domain-investigation-workflow',
    shortTitle: 'Investigate a domain',
    title: 'Investigate a domain',
    seoTitle: 'Domain investigation workflow guide',
    description: 'Move from one domain question to registration, DNS, certificate, website, relationship and case evidence without losing source health or scope.',
    eyebrow: 'Analyst guide',
    summary: Object.freeze([
      'Choose a question, collect the relevant sources, and save reviewed evidence in a case. Use Fast for registration-first triage and Deep when the decision needs supporting website, certificate or network evidence.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Start from supplied material or a target', body: 'For text, messages or documents, open Review a message, link or selected file. Inspect source-linked addresses and labelled hashes; explicitly select relevant phone candidates from plain text. Compare a displayed destination with a separately supplied one, keeping its source and time. For a target question, choose Fast registration triage or deliberate Deep collection.' }),
      Object.freeze({
        title: 'Retain and compare the relevant evidence',
        body: 'Save the reviewed report in a case; original files are a separate choice. Use Retained files to compare text or PNGs. Open Specialist evidence reviews to compare retained domain history and declare source-linked registration boundaries. Keep missing inputs, different conditions and earlier observations visible instead of treating them as absence.',
        exercise: Object.freeze({
          question: 'One capture shows a password field. A second visit times out. Can you say the field was removed?',
          answer: 'No. Keep both observations with their times. There is no later page to compare.',
        }),
      }),
      Object.freeze({ title: 'Record the next bounded decision', body: 'Pin the useful fact, link a conclusion and set a review question. In Response, prepare separate external recipient scopes or an internal containment handoff from selected existing follow-ups and pins. Review disclosure before export; provider resolution cannot close an open internal request. Practise these steps with the supplied fictional case below.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Lookup', usefulFor: 'One target with source-level registration and supporting evidence.', limitation: 'A broad Deep result still represents bounded observations at specific times.' }),
      Object.freeze({ source: 'Bulk', usefulFor: 'Consistent comparison and review queues across a selected set.', limitation: 'Compact Deep does not contain every single-domain evidence field.' }),
      Object.freeze({ source: 'Monitor and cases', usefulFor: 'Retaining decisions, evidence pins, relationships, actions and later changes.', limitation: 'Browser-local history begins only when the analyst deliberately saves it.' }),
    ]),
    questions: Object.freeze([
      'What decision will this collection support?',
      'Which evidence is observed, derived, imported or analyst-authored?',
      'What unknown or contradiction should be carried into the next step?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'IETF RFC 9082: RDAP query format', href: 'https://www.rfc-editor.org/rfc/rfc9082', description: 'Defines registration-data queries and bootstrap discovery.' }),
      Object.freeze({ label: 'IETF RFC 1034: DNS concepts', href: 'https://www.rfc-editor.org/rfc/rfc1034', description: 'Describes the DNS namespace, zones and resolver model.' }),
      Object.freeze({ label: 'IETF RFC 9110: HTTP semantics', href: 'https://www.rfc-editor.org/rfc/rfc9110', description: 'Defines HTTP request, response and representation semantics.' }),
    ]),
    demoHref: '/demo#case-practice',
    demoLabel: 'Practise supplied evidence and handoff review',
    guideHref: '/resources#start',
    guideLabel: 'Choose an investigation path',
    repositoryDoc: 'docs/application-guide.md',
  }),
  Object.freeze({
    slug: 'reporting-and-takedown-guidance',
    shortTitle: 'Reporting and takedown guidance',
    title: 'Prepare an abuse or infringement report',
    seoTitle: 'Abuse and takedown reporting guide',
    description: 'Prepare evidence, choose an official platform or infrastructure route, record delivery and recheck the reported content without assuming removal.',
    eyebrow: 'Response guidance',
    summary: Object.freeze([
      'Retain exact incident links, review the applicable official reporting route and prepare a local evidence packet. Submit the complaint yourself, record delivery and independently recheck the target. Provider acknowledgement does not establish removal.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Preserve and compare the review basis', body: 'Retain the exact object, source and observation time. In a case’s Retained files section, Compare retained text finds shared runs of at least five words in two selected UTF-8 files after NFC normalisation and lowercasing; inspect the source locations. PNG comparison is separate. Correspondence is not authorship or infringement. Record form destinations independently from scripts or suspected endpoints.' }),
      Object.freeze({ title: 'Choose the applicable official route', body: 'Use the official references below for social content, storefronts, app listings, hosted files/forms and advertisements. A custom storefront or ad context needs an evidenced, explicit platform choice. Separate fraud from copyright, trademark and trade-dress grounds; rights routes require the appropriate authority. Registrar, registry, host, proxy/edge, platform and search visibility have different roles and remedies. An edge address is not proof of the origin host.' }),
      Object.freeze({
        title: 'Review each copy, then track its scope',
        body: 'Review each recipient’s exact disclosure before sharing. Packet authorisation status links to the next required review; the full readiness matrix stays available. Internal containment selects retained next-step assertions and linked pins for a security, identity, endpoint or network team; it performs no control and public preview excludes those requests. Record external delivery separately from acknowledgement. Recheck the exact object, and keep unresolved ads, accounts and internal follow-ups open. Print the ordinary case when a reviewed summary is needed.',
        exercise: Object.freeze({
          question: 'A platform confirms receipt of a report about an advert. Can you close the action on the linked page?',
          answer: 'No. Receipt is not removal. Keep the advert and page actions separate and check the exact object for each.',
        }),
      }),
      Object.freeze({ title: 'Correct the record when needed', body: 'For a mistake in a delivered packet, select that delivery and its retained receipt to prepare a separately reviewed correction or withdrawal request. Keep the original record and distinguish a prepared request from a later delivery or acknowledgement. A flag that reuses your own report is not independent confirmation; retain its known source relationship or leave independence unknown.' }),
      Object.freeze({ title: 'Leave a useful checkpoint', body: 'In Review inbox, save a position with the question to revisit. Resume compares the admitted retained subjects, keeps newer unfinished forms and highlights changed or newly matching context. The private question and comparison baseline stay in the workspace, outside reports and backups; no collection or decision is replayed.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Case evidence and incident links', usefulFor: 'Binding the complaint to exact reviewed targets, times, conclusions and limitations.', limitation: 'A retained link or analyst classification does not itself prove a policy or legal violation.' }),
      Object.freeze({ source: 'Official provider guidance', usefulFor: 'Choosing the current safety, impersonation, trademark, copyright or abuse route.', limitation: 'Forms, eligibility rules and disclosure practices change; recheck the official page before submission.' }),
      Object.freeze({ source: 'Later independent observation', usefulFor: 'Recording whether the reported content, account or service remained available at a later time.', limitation: 'One failed request may reflect blocking, authentication, geography or a temporary outage rather than removal.' }),
    ]),
    questions: Object.freeze([
      'Do you have the authority required by the selected safety or rights process?',
      'Does the report identify each exact target and distinguish observations from analyst conclusions?',
      'What later observation would support a closure decision without relying only on provider status text?',
    ]),
    references: PLATFORM_REPORTING_RESOURCE_REFERENCES,
    referencesTitle: 'Official reporting guidance',
    referencesIntroduction: 'Use the provider-owned pages below to verify the current reporting route, eligibility and disclosure terms before submitting anything.',
    demoHref: '/demo#case-practice',
    demoLabel: 'Practise evidence and separate response scopes',
    guideHref: '/resources#report-a-harmful-site',
    guideLabel: 'Report a harmful site',
    repositoryDoc: 'docs/application-guide.md',
  }),
  Object.freeze({
    slug: 'bulk-domain-comparison',
    shortTitle: 'Bulk domain comparison',
    title: 'Compare multiple domains',
    seoTitle: 'Bulk domain comparison guide',
    description: 'Use Bulk Fast or Bulk Deep collection, source-state filters and two-domain comparisons to prioritise a review queue.',
    eyebrow: 'Bulk triage',
    summary: Object.freeze([
      'Collect a selected domain set at a consistent depth, filter the results and compare evidence side by side. Saved views and review queues retain context; row-level source states keep incomplete results distinct from observed absence.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Paste a list or import a file', body: 'Separate entries with new lines, commas, semicolons or tabs. For a CSV file, use a domain column. Put each URL on its own line or quote its CSV field. Bulk checks only the registrable domain of a URL. You can also bring a shortlist from Discover.' }),
      Object.freeze({
        title: 'Select depth and pacing',
        body: 'Fast checks registration, with a possible DNS fallback. Deep adds compact WHOIS, DNS, mail, website, TLS, technology and certificate comparisons. Request pacing limits concurrent lookups. Open a domain in Lookup for the full source detail.',
        exercise: Object.freeze({
          question: 'You have three names and only need registration evidence. Is Bulk Deep necessary?',
          answer: 'Start with Bulk Fast. If a source is unavailable, keep that gap visible when comparing the names.',
        }),
      }),
      Object.freeze({ title: 'Review before acting', body: 'Sort and filter by source state, compare two domains, retain useful relationships, and act only on an explicit selection.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'Per-domain collection state', usefulFor: 'Separating complete, partial, failed and unsettled rows.', limitation: 'A completed request can still contain unavailable individual sources.' }),
      Object.freeze({ source: 'Peer outliers and groups', usefulFor: 'Finding unusual differences and exact shared observations.', limitation: 'Outliers describe only the selected cohort and exclude incomplete DNS evidence.' }),
      Object.freeze({ source: 'Saved Bulk sessions', usefulFor: 'Resuming unsettled rows and comparing later bounded sessions.', limitation: 'Sessions are compact browser-local records, not raw response archives.' }),
    ]),
    questions: Object.freeze([
      'Are the rows comparable by scan depth and source completeness?',
      'Is a shared value rare in this set, or common infrastructure?',
      'Which rows need a full Deep Lookup before a decision?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'IETF RFC 9082: RDAP query format', href: 'https://www.rfc-editor.org/rfc/rfc9082', description: 'Defines the registration-data queries used for comparable domain collection.' }),
      Object.freeze({ label: 'IANA RDAP DNS bootstrap registry', href: 'https://www.iana.org/assignments/rdap-dns/rdap-dns.xhtml', description: 'Maps each DNS zone to its authoritative RDAP service.' }),
    ]),
    demoHref: '/demo',
    demoLabel: 'See fictional Bulk triage',
    guideHref: '/resources#tool-bulk',
    guideLabel: 'Read about Bulk',
    repositoryDoc: 'docs/application-guide.md',
  }),
  Object.freeze({
    slug: 'ip-asn-investigation',
    shortTitle: 'IP and ASN context',
    title: 'IP and ASN context',
    seoTitle: 'IP and ASN investigation guide',
    description: 'Interpret public IP registration, prefixes, routing identifiers and shared infrastructure as bounded investigation pivots.',
    eyebrow: 'Network context',
    summary: Object.freeze([
      'Review the public endpoint, its network registration and routing context. DNS addresses, IP RDAP and shared-infrastructure matches remain separately attributed; a proxy or shared edge does not identify the origin server.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Start from an observed address', body: 'Deep Lookup selects one bounded public endpoint address from collected DNS or TLS evidence and performs one logical IP RDAP enrichment.' }),
      Object.freeze({
        title: 'Read the network registration',
        body: 'Review the holder label, handle, prefixes, country, network type and database freshness as registration context, not hosting attribution.',
        exercise: Object.freeze({
          question: 'Two domains resolve to 192.0.2.10 in a saved example. Does the network holder operate both sites?',
          answer: 'A shared address is a reason to compare observations. The address registration alone does not identify either site operator.',
        }),
      }),
      Object.freeze({ title: 'Use controlled pivots', body: 'Open a reviewed prefix or ASN in external routing tools only when useful. WHOISleuth does not prefetch those destinations or retain their response.' }),
      Object.freeze({ title: 'Keep your place in saved evidence', body: 'In Dashboard saved-work tools, follow a retained domain, address or certificate to its source case. Return to retained infrastructure or use Tab references → Navigation trail to restore the query, filters and view position. Navigation adds no observed relationship.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'DNS and TLS address observation', usefulFor: 'Identifying the public endpoint used by the bounded collection.', limitation: 'The address can differ by location, time, resolver or edge network.' }),
      Object.freeze({ source: 'IP RDAP', usefulFor: 'Registered network, prefix, holder and published abuse-role routes.', limitation: 'Registration does not prove that the holder operates the observed website.' }),
      Object.freeze({ source: 'Common-infrastructure snapshot', usefulFor: 'Qualifying exact reviewed cloud, delivery and resolver ranges.', limitation: 'Coverage is bounded, and a match does not identify a tenant or origin.' }),
    ]),
    questions: Object.freeze([
      'Was the address observed from DNS, TLS, a redirect or imported evidence?',
      'Could a shared edge or platform explain the relationship?',
      'Does a routing pivot add evidence, or only another shared neighbour?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'IETF RFC 9082: RDAP query format', href: 'https://www.rfc-editor.org/rfc/rfc9082', description: 'Defines RDAP queries for IP networks and autonomous systems.' }),
      Object.freeze({ label: 'IANA RDAP IP bootstrap registry', href: 'https://www.iana.org/assignments/rdap-ip/rdap-ip.xhtml', description: 'Maps IP ranges to the responsible RDAP services.' }),
      Object.freeze({ label: 'IETF RFC 4632: classless routing', href: 'https://www.rfc-editor.org/rfc/rfc4632', description: 'Defines CIDR address-prefix notation and aggregation.' }),
    ]),
    demoHref: '/demo',
    demoLabel: 'Inspect fictional network context',
    guideHref: '/resources#glossary',
    guideLabel: 'Review IP and ASN terminology',
    repositoryDoc: 'docs/registry-data-contract.md',
  }),
  Object.freeze({
    slug: 'local-first-osint',
    shortTitle: 'Local-first investigation',
    title: 'Local-first investigation storage',
    seoTitle: 'Local-first OSINT and browser storage',
    description: 'Understand what WHOISleuth keeps in the browser, what reaches public sources, and how deliberate exports preserve portability without hosted custody.',
    eyebrow: 'Privacy and storage',
    summary: Object.freeze([
      'Browser workspaces keep cases, notes and saved observations in IndexedDB for this site, without automatic upload or sync. Collection still contacts selected sources; workspace archives provide backup and transfer.',
      'The optional local application keeps saved work and original files in a folder you choose. Signing out or clearing browser site data does not delete that folder.',
    ]),
    steps: Object.freeze([
      Object.freeze({ title: 'Keep collection and retention separate', body: 'Opening a tool does not save its result. The analyst must choose a case, snapshot, watchlist, relationship or export action.' }),
      Object.freeze({
        title: 'Back up and check original files',
        body: 'Download a versioned encrypted workspace archive or the separately labelled unencrypted format. Review the missing-original checklist: a retained file reference without its bytes is not a recovered original. Restore the required bytes before relying on a complete file export. WHOISleuth does not send the passphrase or offer a way to recover it.',
        exercise: Object.freeze({
          question: 'Your restored Case lists a screenshot, but its bytes are missing. Can you export the original?',
          answer: 'No. A file reference cannot reconstruct the image. Find and restore the original before relying on a complete export.',
        }),
      }),
      Object.freeze({ title: 'Reopen without replacing evidence', body: 'Reopen a saved acquisition-review JSON to preview earlier manual fields, accept deliberately and reconfirm against current Lookup evidence. Use ordinary case printing for a reviewed record summary, not an original-file backup. If workspace controls are unavailable, Dashboard Support diagnostics reports capabilities such as Web Locks; named workspaces require it and IndexedDB.' }),
    ]),
    evidence: Object.freeze([
      Object.freeze({ source: 'IndexedDB workspace', usefulFor: 'Bounded cases, profiles, watchlists, rules, sessions and reviewed observations.', limitation: 'The active unlocked browser workspace is plaintext and same-origin code can access it.' }),
      Object.freeze({ source: 'Workspace archive', usefulFor: 'Backup, transfer, integrity checks and reviewed non-destructive import.', limitation: 'Recipients can read unencrypted exports, and passphrases cannot be recovered.' }),
      Object.freeze({ source: 'Optional hosted monitoring', usefulFor: 'Scheduled compact watchlist checks when explicitly configured.', limitation: 'It is a separate encrypted, shared-workspace capability and not the default storage model.' }),
    ]),
    questions: Object.freeze([
      'Does this fact need to be retained, or only viewed temporarily?',
      'Which fields would an export recipient actually need?',
      'Is an encrypted archive recent enough to recover this workspace?',
    ]),
    references: Object.freeze([
      Object.freeze({ label: 'W3C Indexed Database API', href: 'https://www.w3.org/TR/IndexedDB/', description: 'Defines the browser database used for local structured records.' }),
      Object.freeze({ label: 'W3C Web Cryptography API', href: 'https://www.w3.org/TR/WebCryptoAPI/', description: 'Defines the browser cryptographic primitives used by encrypted exports.' }),
    ]),
    demoHref: '/demo',
    demoLabel: 'Explore the storage-safe demo',
    guideHref: '/resources#faq',
    guideLabel: 'Read privacy and export answers',
    repositoryDoc: 'docs/browser-local-data.md',
  }),
]);

export function publicResource(slug: unknown): PublicResource | null {
  return typeof slug === 'string'
    ? PUBLIC_RESOURCES.find((resource) => resource.slug === slug) ?? null
    : null;
}

export { PUBLIC_RESOURCE_SLUGS };
