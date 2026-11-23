// Small, explicitly reviewed catalogue of registrar-published abuse reporting
// routes, keyed by registrar IANA ID. A route is offered only when the
// registration evidence resolved one numeric registrar IANA ID and the entry is
// inside its review window. It makes no request, never replaces a route the
// registry or registrar published in RDAP or WHOIS, and never decides whether a
// report should be sent.

import { normalizeExplicitIsoTimestamp as timestamp } from '../evidence/observation.mts';

export type RegistrarReportingChannel = 'email' | 'url';

export type RegistrarReportingCatalogueEntry = Readonly<{
  id: string;
  registrarLabel: string;
  ianaIds: readonly number[];
  channel: RegistrarReportingChannel;
  contact: string;
  officialSourceUrl: string;
  reviewedAt: string;
  reviewAfter: string;
  reportingNotes: readonly string[];
}>;

export type RegistrarReportingRoute = Readonly<{
  id: string;
  registrarLabel: string;
  ianaId: string;
  channel: RegistrarReportingChannel;
  contact: string;
  officialSourceUrl: string;
  reviewedAt: string;
  reviewAfter: string;
  reportingNotes: readonly string[];
  limitations: readonly string[];
}>;

export type RegistrarReportingRouteResolution = Readonly<{
  state: 'found' | 'stale' | 'not_catalogued' | 'unavailable';
  route: RegistrarReportingRoute | null;
  detail: string;
}>;

const REVIEWED_AT = '2026-11-22';
const REVIEW_AFTER = '2027-05-22';

function entry(value: RegistrarReportingCatalogueEntry): RegistrarReportingCatalogueEntry {
  return Object.freeze({ ...value, ianaIds: Object.freeze([...value.ianaIds]), reportingNotes: Object.freeze([...value.reportingNotes]) });
}

/**
 * Each entry was read on the registrar's own site on the review date. Notes
 * summarise what that page asks reporters to provide; they are not copied
 * policy text and do not describe the registrar's obligations.
 */
export const REGISTRAR_REPORTING_ROUTE_CATALOGUE: readonly RegistrarReportingCatalogueEntry[] = Object.freeze([
  entry({
    id: 'alibaba-cloud',
    registrarLabel: 'Alibaba Cloud',
    // Each ID is an accredited Alibaba Cloud registrar entity covered by the same domain abuse documentation.
    ianaIds: [420, 1599, 3819],
    channel: 'email',
    contact: 'domainabuse@service.aliyun.com',
    officialSourceUrl: 'https://www.alibabacloud.com/help/en/dws/security-and-compliance/handling-of-copyright-infringements-and-domain-name-abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Use this mailbox or the Reporting Center for illegal or harmful content; infringement claims go through the Reporting Center instead.',
      'Reports without valid proof of abuse are not accepted; accepted reports are forwarded to the reported party within 5 business days.',
    ],
  }),
  entry({
    id: 'cloudflare',
    registrarLabel: 'Cloudflare',
    ianaIds: [1910],
    channel: 'url',
    contact: 'https://abuse.cloudflare.com/',
    officialSourceUrl: 'https://www.cloudflare.com/trust-hub/reporting-abuse/',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'Choose the Registrar category for abuse of the domain name; the other categories cover content served through its network.',
      'A registrar abuse mailbox is also published, but the form is the preferred route.',
    ],
  }),
  entry({
    id: 'dynadot-family',
    registrarLabel: 'Dynadot and its Dynadot-named affiliates',
    // IANA lists every one of these accredited registrars with Dynadot's RDAP service.
    ianaIds: [472, 1559, 1637, 1638, 1651, 1652, 1653, 1718, 1719, 1720, 1864, 1865, 1866, 1867, 2282, 2283, 2284, 2285, 2286, 4031, 4032, 4033, 4034, 4035],
    channel: 'url',
    contact: 'https://www.dynadot.com/report-abuse',
    officialSourceUrl: 'https://www.dynadot.com/report-abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Choose the abuse type first; each type opens its own form, and reports without concrete evidence may be delayed.',
      'Replies are sent only when the registrar needs more information.',
    ],
  }),
  entry({
    id: 'gandi',
    registrarLabel: 'Gandi',
    ianaIds: [81],
    channel: 'url',
    contact: 'https://help.gandi.net/en/abuse',
    officialSourceUrl: 'https://help.gandi.net/en/abuse',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'The form asks what the report concerns and the abuse type, and accepts attachments.',
    ],
  }),
  entry({
    id: 'gmo-onamae',
    registrarLabel: 'GMO Internet (Onamae.com)',
    ianaIds: [49],
    channel: 'url',
    contact: 'https://www.onamae.com/abuse/en/',
    officialSourceUrl: 'https://www.onamae.com/abuse/en/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The English form asks you to choose spam, inappropriate content, trademark infringement or other.',
    ],
  }),
  entry({
    id: 'gname',
    registrarLabel: 'Gname',
    ianaIds: [1923],
    channel: 'url',
    contact: 'https://www.gname.com/abuse',
    officialSourceUrl: 'https://www.gname.com/abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Choose the abuse category and provide evidence; reports are reviewed within three working days and the outcome is sent to the reporter.',
      'Questions about a report go to the complaints mailbox listed on the same page.',
    ],
  }),
  entry({
    id: 'godaddy',
    registrarLabel: 'GoDaddy',
    ianaIds: [146],
    channel: 'url',
    contact: 'https://legalportal.godaddy.com/abuse',
    officialSourceUrl: 'https://legalportal.godaddy.com/abuse',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'Start from the category that matches the incident, such as phishing or malware; each category has its own report.',
    ],
  }),
  entry({
    id: 'hostinger',
    registrarLabel: 'Hostinger',
    ianaIds: [1636],
    channel: 'url',
    contact: 'https://www.hostinger.com/report-abuse',
    officialSourceUrl: 'https://www.hostinger.com/report-abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Choose the abuse type, such as phishing, malware or spam; an abuse mailbox is also listed as an alternative.',
    ],
  }),
  entry({
    id: 'ionos',
    registrarLabel: 'IONOS',
    ianaIds: [83],
    channel: 'email',
    contact: 'abuse@ionos.com',
    officialSourceUrl: 'https://www.ionos.com/terms-gtc/domain/terms-abuse/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Reports are not answered individually; include the domains, URLs, IP addresses and complete email headers, and name one abuse type per report.',
      'Reports are matched automatically, so give details in plain text and use current WHOIS or RDAP registration data.',
    ],
  }),
  entry({
    id: 'name-com',
    registrarLabel: 'Name.com',
    ianaIds: [625],
    channel: 'url',
    contact: 'https://www.name.com/abuse',
    officialSourceUrl: 'https://www.name.com/abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The form asks for the domain and an abuse type such as phishing or malware, and accepts a supporting file.',
      'Law enforcement and similar authorities are given a separate phone line on the same page.',
    ],
  }),
  entry({
    id: 'namebright',
    registrarLabel: 'NameBright',
    ianaIds: [1441],
    channel: 'email',
    contact: 'abuse@namebright.com',
    officialSourceUrl: 'https://www.namebright.com/trust-security',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Send the details of the abuse; domain disputes follow the separate dispute policy.',
    ],
  }),
  entry({
    id: 'namecheap',
    registrarLabel: 'Namecheap',
    ianaIds: [1068],
    channel: 'email',
    contact: 'abuse@namecheap.com',
    officialSourceUrl: 'https://www.namecheap.com/support/knowledgebase/article.aspx/9196/5/how-and-where-can-i-file-abuse-complaints/',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'This mailbox covers domains registered with the registrar; hosted content has a separate address on the same page.',
      'For phishing, include the abusive URLs, the impersonated site, and the country and browser used to view the page, because content may vary by location or device.',
    ],
  }),
  entry({
    id: 'namesilo',
    registrarLabel: 'NameSilo',
    ianaIds: [1479],
    channel: 'url',
    contact: 'https://www.namesilo.com/report_abuse.php',
    officialSourceUrl: 'https://www.namesilo.com/support/v2/articles/policies/abuse-reporting-procedures',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'All reports go through the form; the registrar asks the registrant to respond within 72 hours before deciding on further action.',
      'It does not host websites or send email, and does not arbitrate trademark or copyright disputes.',
    ],
  }),
  entry({
    id: 'newfold-digital',
    registrarLabel: 'Newfold Digital registrars (Network Solutions, Register.com, Domain.com, Bluehost)',
    // The form lists each of these brands; other Newfold registrar IDs are not matched.
    ianaIds: [2, 9, 886, 1154],
    channel: 'url',
    contact: 'https://www.newfold.com/abuse',
    officialSourceUrl: 'https://www.newfold.com/abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Select the brand that sponsors the domain; each report receives a case ID.',
      'Replies are at the provider\'s discretion and may not include specific updates.',
    ],
  }),
  entry({
    id: 'ovhcloud',
    registrarLabel: 'OVHcloud',
    ianaIds: [433],
    channel: 'url',
    contact: 'https://www.ovhcloud.com/en/abuse/',
    officialSourceUrl: 'https://www.ovhcloud.com/en/abuse/',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'One form covers illegal content or activity across the provider\'s services; state that the report concerns a domain registration.',
    ],
  }),
  entry({
    id: 'porkbun',
    registrarLabel: 'Porkbun',
    ianaIds: [1861],
    channel: 'url',
    contact: 'https://porkbun.com/abuse',
    officialSourceUrl: 'https://porkbun.com/abuse',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'Verifiable evidence is required with every report.',
      'The registrar acts on DNS abuse and does not arbitrate content or trademark disputes.',
    ],
  }),
  entry({
    id: 'publicdomainregistry',
    registrarLabel: 'PublicDomainRegistry (PDR)',
    // IANA lists both IDs as PDR (one trades as publicdomainregistry.com).
    ianaIds: [303, 1085],
    channel: 'email',
    contact: 'abuse-contact@publicdomainregistry.com',
    officialSourceUrl: 'https://publicdomainregistry.com/report-abuse-2/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'For spam include the complete message headers and body; for phishing or malware include evidence of the abuse.',
      'Compromised sites usually get a warning to the registrant first, while deliberate phishing, malware and fraud domains are suspended directly.',
    ],
  }),
  entry({
    id: 'spaceship',
    registrarLabel: 'Spaceship',
    ianaIds: [3862],
    channel: 'email',
    contact: 'abuse@spaceship.com',
    officialSourceUrl: 'https://www.spaceship.com/legal/how-to-report-abuse-incidents-in-spaceship/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'For phishing, include the abusive domains and URLs, the impersonated site, and the country and browser used to view the page.',
      'The page lists the evidence expected for each abuse type.',
    ],
  }),
  entry({
    id: 'squarespace-domains',
    registrarLabel: 'Squarespace Domains',
    ianaIds: [895, 3827],
    channel: 'url',
    contact: 'https://support.squarespace.com/hc/en-us/articles/11580957865869-Submit-an-abuse-report-for-a-site-hosted-on-Squarespace',
    officialSourceUrl: 'https://domains.squarespace.com/icann-policies',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'Separate forms are listed for malware, phishing and spam involving domains registered through it.',
    ],
  }),
  entry({
    id: 'tucows-family',
    registrarLabel: 'Tucows family of registrars',
    ianaIds: [48, 69, 85, 106],
    channel: 'url',
    contact: 'https://bullwark.tucows.com/report',
    officialSourceUrl: 'https://tucowsdomains.com/report-abuse/',
    reviewedAt: REVIEWED_AT,
    reviewAfter: REVIEW_AFTER,
    reportingNotes: [
      'One form serves the registrars in this family; reports are acknowledged with a case number.',
      'Content complaints go to the registrant and host first; the registrar acts on the abuse types it lists.',
    ],
  }),
  entry({
    id: 'wild-west-domains',
    registrarLabel: 'Wild West Domains',
    ianaIds: [440],
    channel: 'url',
    contact: 'https://legalportal.godaddy.com/abuse',
    officialSourceUrl: 'https://www.wildwestdomains.com/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The registrar\'s own Report Abuse link opens GoDaddy\'s abuse portal; choose the category that matches the incident.',
      'An abuse mailbox is also listed on its site.',
    ],
  }),
  entry({
    id: 'wix',
    registrarLabel: 'Wix',
    ianaIds: [3817],
    channel: 'url',
    contact: 'https://www.wix.com/abuse',
    officialSourceUrl: 'https://www.wix.com/abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Choose phishing or spam, copyright, trademark or general abuse; each report receives a ticket ID and usually takes about three business days.',
    ],
  }),
]);

const BY_IANA_ID: ReadonlyMap<string, RegistrarReportingCatalogueEntry> = new Map(
  REGISTRAR_REPORTING_ROUTE_CATALOGUE.flatMap((item) => item.ianaIds.map((id) => [String(id), item] as const)),
);

function registrarIanaId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d{1,8}$/u.test(trimmed) && Number(trimmed) > 0 ? String(Number(trimmed)) : null;
}

export function resolveRegistrarReportingRoute(
  registrarIanaIdValue: unknown,
  now: Date = new Date(),
): RegistrarReportingRouteResolution {
  const ianaId = registrarIanaId(registrarIanaIdValue);
  if (!ianaId) return {
    state: 'unavailable',
    route: null,
    detail: 'No single numeric registrar IANA ID was available, so no catalogue route was matched.',
  };
  const item = BY_IANA_ID.get(ianaId);
  if (!item) return {
    state: 'not_catalogued',
    route: null,
    detail: `Registrar IANA ID ${ianaId} has no reviewed catalogue route; use the routes the registration sources published.`,
  };
  const evaluatedAt = now instanceof Date && Number.isFinite(now.getTime()) ? Date.parse(timestamp(now.toISOString()) ?? '') : Number.NaN;
  const reviewedAt = Date.parse(timestamp(`${item.reviewedAt}T00:00:00.000Z`) ?? '');
  const reviewAfter = Date.parse(timestamp(`${item.reviewAfter}T00:00:00.000Z`) ?? '');
  if (!Number.isFinite(evaluatedAt) || !Number.isFinite(reviewedAt) || !Number.isFinite(reviewAfter)
    || reviewAfter <= reviewedAt || evaluatedAt < reviewedAt) return {
    state: 'unavailable',
    route: null,
    detail: 'The catalogue review window could not be evaluated at this time, so no catalogue route was offered.',
  };
  if (evaluatedAt >= reviewAfter) return {
    state: 'stale',
    route: null,
    detail: `The ${item.registrarLabel} catalogue route reached its review date (${item.reviewAfter}) and was withheld until it is rechecked.`,
  };
  return {
    state: 'found',
    route: Object.freeze({
      id: `registrar-catalogue:${item.id}:${item.channel}:${item.contact.toLowerCase()}`,
      registrarLabel: item.registrarLabel,
      ianaId,
      channel: item.channel,
      contact: item.contact,
      officialSourceUrl: item.officialSourceUrl,
      reviewedAt: item.reviewedAt,
      reviewAfter: item.reviewAfter,
      reportingNotes: item.reportingNotes,
      limitations: Object.freeze([
        `Matched only by registrar IANA ID ${ianaId}; routes published in the registration sources remain separately attributed.`,
        `The registrar's reporting page was reviewed on ${item.reviewedAt} and must be rechecked before ${item.reviewAfter}.`,
        'WHOISleuth did not test this route or decide whether a report should be sent.',
      ]),
    }),
    detail: `A reviewed ${item.registrarLabel} reporting route matched registrar IANA ID ${ianaId}.`,
  };
}

const REVIEW_WARNING_DAYS = 30;

/** Offline review-window health for the maintainer source-health report. */
export function registrarReportingCatalogueHealth(now: Date = new Date()) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('Registrar reporting-route health requires a valid review time.');
  }
  const entries = REGISTRAR_REPORTING_ROUTE_CATALOGUE;
  const time = (date: string) => Date.parse(`${date}T00:00:00.000Z`);
  const reviewedAt = `${entries.map((item) => item.reviewedAt).sort()[0]}T00:00:00.000Z`;
  const reviewAfter = `${entries.map((item) => item.reviewAfter).sort()[0]}T00:00:00.000Z`;
  const unavailableRouteCount = entries.filter((item) => now.getTime() < time(item.reviewedAt)).length;
  const staleRouteCount = entries.filter((item) => now.getTime() >= time(item.reviewAfter)).length;
  const reviewedMs = Date.parse(reviewedAt);
  const reviewAfterMs = Date.parse(reviewAfter);
  const state = now.getTime() < reviewedMs
    ? 'unavailable'
    : now.getTime() >= reviewAfterMs
      ? 'stale'
      : unavailableRouteCount || now.getTime() >= reviewAfterMs - (REVIEW_WARNING_DAYS * 86_400_000)
        ? 'limited'
        : 'current';
  return Object.freeze({
    state,
    reviewedAt,
    reviewAfter,
    ageDays: now.getTime() < reviewedMs ? null : Math.floor((now.getTime() - reviewedMs) / 86_400_000),
    reviewDueInDays: Math.ceil((reviewAfterMs - now.getTime()) / 86_400_000),
    routeCount: entries.length,
    registrarIdCount: entries.reduce((total, item) => total + item.ianaIds.length, 0),
    unavailableRouteCount,
    staleRouteCount,
    currentRouteCount: entries.length - unavailableRouteCount - staleRouteCount,
  });
}
