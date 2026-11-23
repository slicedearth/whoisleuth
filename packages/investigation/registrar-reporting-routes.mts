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
    id: 'csc',
    registrarLabel: 'CSC Corporate Domains',
    ianaIds: [299],
    channel: 'email',
    contact: 'domainabuse@cscglobal.com',
    officialSourceUrl: 'https://www.cscglobal.com/cscglobal/pdfs/Abuse%20Report%20Tracking%20Procedure.pdf',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The abuse procedure linked from the registrar\'s site lists this mailbox and a phone line; CSC works with the registrant and, where needed, the registry to resolve reports.',
    ],
  }),
  entry({
    id: 'dnspod',
    registrarLabel: 'DNSPod (Tencent Cloud)',
    ianaIds: [1697],
    channel: 'url',
    contact: 'https://www.tencentcloud.com/report-platform/dnsabuse',
    officialSourceUrl: 'https://www.dnspod.com/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The registrar\'s complaint link opens Tencent Cloud\'s domain abuse form, which asks for the domain, an abuse category, details and supporting screenshots.',
    ],
  }),
  entry({
    id: 'dreamhost',
    registrarLabel: 'DreamHost',
    ianaIds: [431],
    channel: 'email',
    contact: 'abuse@dreamhost.com',
    officialSourceUrl: 'https://www.dreamhost.com/legal/abuse/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Include IP addresses, domain names, timestamps, URLs and a detailed description; a personal reply is not guaranteed.',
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
    id: 'ename',
    registrarLabel: 'eName',
    ianaIds: [1331],
    channel: 'url',
    contact: 'https://www.ename.net/thematic/report/index',
    officialSourceUrl: 'https://www.ename.net/thematic/report/index',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The reporting platform (in Chinese) has separate reports for infringement, illegal content, and malicious activity such as phishing or malware.',
      'Reports are reviewed within one working day and acted on within two, and the reporter is told the outcome.',
    ],
  }),
  entry({
    id: 'epik',
    registrarLabel: 'Epik',
    ianaIds: [617],
    channel: 'email',
    contact: 'abuse@epik.com',
    officialSourceUrl: 'https://www.epik.com/abuse-policy/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The policy lists the evidence expected for each abuse type; for phishing include the domains, URLs, impersonated site and the browser used.',
      'Complaints that cannot be verified, or that concern activity its terms do not prohibit, may not lead to action.',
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
    id: 'internet-bs',
    registrarLabel: 'Internet.bs',
    ianaIds: [2487],
    channel: 'url',
    contact: 'https://abuse.cleandns.space/cleandns',
    officialSourceUrl: 'https://internetbs.net/en/termsandconditions.html',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The anti-abuse policy directs general abuse reports to a third-party abuse-handling form; registries and law enforcement have a separate contact.',
      'A domain is suspended only for a clear breach that the customer has not addressed within a reasonable time.',
    ],
  }),
  entry({
    id: 'internetx',
    registrarLabel: 'InterNetX',
    ianaIds: [151],
    channel: 'email',
    contact: 'abuse@internetx.com',
    officialSourceUrl: 'https://www.internetx.com/en/legal/abuse/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Reports are not answered individually; include the domains, URLs, IP addresses and complete email headers, and name one abuse type per report.',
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
    id: 'joker',
    registrarLabel: 'Joker.com',
    ianaIds: [113],
    channel: 'email',
    contact: 'abuse@joker.com',
    officialSourceUrl: 'https://joker.com/faq/books/jokercom-faq-en/page/reporting-domain-name-abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'For phishing, describe the issue, give the direct URL and include evidence such as the impersonated site and screenshots.',
    ],
  }),
  entry({
    id: 'key-systems',
    registrarLabel: 'Key-Systems',
    // IANA lists both Key-Systems entities with the same RDAP service.
    ianaIds: [269, 1345],
    channel: 'email',
    contact: 'abuse@key-systems.net',
    officialSourceUrl: 'https://www.key-systems.net/en/contact/complaint-and-abuse-report-procedure/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Abuse reports go to this mailbox; service complaints use a separate address and escalation route on the same page.',
    ],
  }),
  entry({
    id: 'markmonitor',
    registrarLabel: 'MarkMonitor',
    // IANA lists both MarkMonitor entities with the same RDAP service.
    ianaIds: [292, 3838],
    channel: 'url',
    contact: 'https://corp.markmonitor.com/domain/ui/abuse-report',
    officialSourceUrl: 'https://www.markmonitor.com/abuse-policy/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Reports must be well-founded and concern a domain it sponsors; abuse of the registrant\'s own email or online services is usually not domain name abuse.',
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
    id: 'name-srs',
    registrarLabel: 'Name SRS',
    ianaIds: [638],
    channel: 'email',
    contact: 'abuse@namesrs.com',
    officialSourceUrl: 'https://namesrs.com/#conditions',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Replies are sent once a case is opened, usually within three days; measures are handled internally and usually only the registrant is informed.',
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
    registrarLabel: 'Newfold Digital brands',
    // Network Solutions, Register.com, Domain.com and Bluehost: the form lists each
    // of these brands; other Newfold registrar IDs are not matched.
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
    id: 'nicenic',
    registrarLabel: 'NiceNIC',
    ianaIds: [3765],
    channel: 'url',
    contact: 'https://nicenic.com/reportabuse.php',
    officialSourceUrl: 'https://nicenic.com/reportabuse.php',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Choose a reporting category or email the abuse team listed on the page; no account is needed.',
      'Substantiate the report with concrete evidence; what is expected varies by abuse type.',
    ],
  }),
  entry({
    id: 'one-api',
    registrarLabel: '1API',
    ianaIds: [1387],
    channel: 'url',
    contact: 'https://abuse.cleandns.space/cleandns',
    officialSourceUrl: 'https://www.1api.net/contact',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The contact page directs general abuse reports to a third-party abuse-handling form; registries and law enforcement have a separate contact.',
    ],
  }),
  entry({
    id: 'one-two-three-reg',
    registrarLabel: '123 Reg',
    ianaIds: [1515],
    channel: 'url',
    contact: 'https://legalportal.godaddy.com/abuse/emea',
    officialSourceUrl: 'https://www.123-reg.co.uk/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The registrar\'s Report Abuse link opens GoDaddy\'s EMEA reporting portal, which offers EU Digital Services Act and UK Online Safety Act reports.',
    ],
  }),
  entry({
    id: 'openprovider',
    registrarLabel: 'Openprovider (Hosting Concepts)',
    ianaIds: [1647],
    channel: 'url',
    contact: 'https://www.openprovider.com/company/contact-us/report-abuse',
    officialSourceUrl: 'https://www.openprovider.com/company/contact-us/report-abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Most domains are sold through resellers; reports are reviewed and, where appropriate, forwarded to the responsible reseller.',
      'The page points to the registrar community guide on writing effective DNS abuse reports.',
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
    id: 'realtime-register',
    registrarLabel: 'Realtime Register',
    ianaIds: [839],
    channel: 'email',
    contact: 'abuse@realtimeregister.com',
    officialSourceUrl: 'https://realtimeregister.com/legal-trust/abuse',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Most domains are sold through resellers, and it does not provide website hosting or email, so content complaints may also need the host.',
      'Reports are usually analysed within 24 hours, and every report receives a response.',
    ],
  }),
  entry({
    id: 'register-it',
    registrarLabel: 'Register.it (Register SPA)',
    ianaIds: [168],
    channel: 'url',
    contact: 'https://www.register.it/abuse/',
    officialSourceUrl: 'https://www.register.it/abuse/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The page (in Italian) recommends its form over the abuse mailbox; give the domain, the site address and a description.',
    ],
  }),
  entry({
    id: 'sav',
    registrarLabel: 'Sav.com and its numbered affiliates',
    // IANA lists every one of these as an accredited Sav.com, LLC registrar.
    ianaIds: [
      609, 3891, 3892, 3893, 3894, 3895, 3896, 3897, 3898, 3899, 3900, 3901,
      3902, 3903, 3904, 3905, 3906, 3907, 3908, 3909, 3910, 3911, 3912, 3913,
      3914, 3915, 3916, 3917, 3918, 3919, 3920, 3921, 3922, 3923, 3924, 3925,
      3926, 3927, 3928, 3929, 3930, 3931, 3932, 3933, 3934, 3935, 3936, 3937,
      3938, 3939, 3940,
    ],
    channel: 'url',
    contact: 'https://abuse.sav.com/sav',
    officialSourceUrl: 'https://abuse.sav.com/sav',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'Give the full URL of the reported page and a detailed description, and choose the matching abuse type; miscategorised reports may be rejected.',
      'Report status can be checked later from the same page.',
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
    id: 'webnic',
    registrarLabel: 'WebNIC',
    ianaIds: [460],
    channel: 'email',
    contact: 'compliance_abuse@webnic.cc',
    officialSourceUrl: 'https://webnic.cc/report-abuse/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The page lists the evidence needed for each abuse type, such as the original spam message with full headers.',
      'It does not host websites, so investigations can take longer; contacting the host may also help.',
    ],
  }),
  entry({
    id: 'west-cn',
    registrarLabel: 'West.cn (Chengdu West Dimension)',
    ianaIds: [1556],
    channel: 'email',
    contact: 'abuse@west.cn',
    officialSourceUrl: 'https://www.west.cn/faq/list.asp?unid=926',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'For phishing and other clearly illegal use, complete the form attached to the page (in Chinese) and email it with evidence such as screenshots; replies within two working days.',
      'Infringement complaints use a different mailbox on the same page.',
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
  entry({
    id: 'xin-net',
    registrarLabel: 'Xin Net',
    ianaIds: [120],
    channel: 'url',
    contact: 'https://www.xinnet.com/report/report.html',
    officialSourceUrl: 'https://www.xinnet.com/report/report.html',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The report centre (in Chinese) has separate reports for illegal content, intellectual property infringement, and fraud or phishing; mailboxes are listed for reporters who cannot sign in.',
    ],
  }),
  entry({
    id: 'xserver',
    registrarLabel: 'XServer',
    ianaIds: [1557],
    channel: 'url',
    contact: 'https://www.xdomain.ne.jp/domain_abuse_contact/general/',
    officialSourceUrl: 'https://www.xdomain.ne.jp/domain_abuse_contact/general/',
    reviewedAt: '2026-11-23',
    reviewAfter: '2027-05-23',
    reportingNotes: [
      'The page (in Japanese) requires evidence such as the URL or a screenshot showing the abuse; reports without evidence are not handled.',
      'Website content complaints go to the hosting provider, and trademark disputes to UDRP, URS or the JP dispute policy.',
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
