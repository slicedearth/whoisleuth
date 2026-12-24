// Registry compatibility metadata. IANA bootstrap and referral discovery
// remain authoritative. Explicit query profiles may alter only the first
// referred registry query after a fixture-backed adapter is integrated.

export const REGISTRY_STANDARDS_COVERAGE_SCHEMA = 'whoisleuth.registry-standards-coverage';

type CoverageState = 'discovery_only' | 'access_documented' | 'fixture_verified';
type RegistryClass = 'country-code' | 'generic' | 'generic-restricted' | 'sponsored' | 'infrastructure' | 'unknown';
type WhoisQueryProfile =
  | 'plain-domain'
  | 'denic-domain-ace'
  | 'jprs-domain-english'
  | 'registry-domain-unicode';
type WhoisAccessProfile = 'iana-referral' | 'registry-policy-restricted' | 'source-ip-authorization-required' | 'no-iana-service';
type RdapAccessProfile = 'iana-bootstrap' | 'no-iana-service';

type RegistryCapability = {
  id: string;
  suffixes: string[];
  registryClass: RegistryClass;
  rdapDiscovery: 'iana-bootstrap';
  whoisDiscovery: 'iana-referral';
  whoisQueryProfile: WhoisQueryProfile;
  whoisQueryScope: 'first-referral';
  whoisEncodingProfile: 'utf-8';
  whoisParserProfile: string;
  whoisAccessProfile: WhoisAccessProfile;
  rdapAccessProfile: RdapAccessProfile;
  coverageState: CoverageState;
  fixtureScenarios: string[];
  verificationFiles: string[];
  documentationUrls: string[];
  officialLookupUrl: string | null;
  limitation: string;
};

type RegistryCompatibilityRow = RegistryCapability & {
  explicitSuffixProfile: boolean;
};

type RegistryStandardsCoverageSnapshot = {
  schema: typeof REGISTRY_STANDARDS_COVERAGE_SCHEMA;
  version: number;
  verifiedAt: string;
  sources: {
    rootZoneVersion: string;
    rootZoneLastUpdatedAt: string;
    rootZoneTldSetSha256: string;
    rdapBootstrapPublication: string;
    rdapBootstrapVersion: string;
    urls: string[];
  };
  counts: {
    activeTlds: number;
    countryCode: number;
    nonCountryCode: number;
    generic: number;
    genericRestricted: number;
    sponsored: number;
    infrastructure: number;
    rdapBootstrapServiceGroups: number;
    genericAndRestrictedRdapCovered: number;
    sponsoredRdapCovered: number;
    infrastructureRdapCovered: number;
  };
  exceptions: Array<{
    suffix: string;
    registryClass: Exclude<RegistryClass, 'country-code' | 'generic' | 'generic-restricted' | 'unknown'>;
    rdapAccessProfile: RdapAccessProfile;
    whoisAccessProfile: WhoisAccessProfile;
  }>;
  interpretation: string;
};

type RegistryCapabilitySeed = Pick<
  RegistryCapability,
  'id' | 'suffixes' | 'registryClass' | 'whoisParserProfile' | 'fixtureScenarios'
> & Partial<Omit<
  RegistryCapability,
  'id' | 'suffixes' | 'registryClass' | 'whoisParserProfile' | 'fixtureScenarios'
>>;

const REGISTRY_CAPABILITIES_VERSION = 34;
const MAX_CAPABILITY_INPUT_LENGTH = 253;

const REGISTRY_STANDARDS_COVERAGE_SNAPSHOT = Object.freeze({
  schema: REGISTRY_STANDARDS_COVERAGE_SCHEMA,
  version: 1,
  verifiedAt: '2026-12-05',
  sources: Object.freeze({
    rootZoneVersion: '2026120500',
    rootZoneLastUpdatedAt: '2026-12-05T07:07:01.000Z',
    rootZoneTldSetSha256: '6d44b0469ca01c6b5037a5f1597289cc2f7a20519bec4302e5136d31e14ce572',
    rdapBootstrapPublication: '2026-12-02T20:00:03.000Z',
    rdapBootstrapVersion: '1.0',
    urls: Object.freeze([
      'https://data.iana.org/TLD/tlds-alpha-by-domain.txt',
      'https://data.iana.org/rdap/dns.json',
      'https://www.iana.org/domains/root/db',
    ]),
  }),
  counts: Object.freeze({
    activeTlds: 1435,
    countryCode: 309,
    nonCountryCode: 1126,
    generic: 1108,
    genericRestricted: 3,
    sponsored: 14,
    infrastructure: 1,
    rdapBootstrapServiceGroups: 594,
    genericAndRestrictedRdapCovered: 1111,
    sponsoredRdapCovered: 12,
    infrastructureRdapCovered: 0,
  }),
  exceptions: Object.freeze([
    Object.freeze({
      suffix: 'edu', registryClass: 'sponsored' as const,
      rdapAccessProfile: 'no-iana-service' as const,
      whoisAccessProfile: 'iana-referral' as const,
    }),
    Object.freeze({
      suffix: 'mil', registryClass: 'sponsored' as const,
      rdapAccessProfile: 'no-iana-service' as const,
      whoisAccessProfile: 'no-iana-service' as const,
    }),
    Object.freeze({
      suffix: 'arpa', registryClass: 'infrastructure' as const,
      rdapAccessProfile: 'no-iana-service' as const,
      whoisAccessProfile: 'iana-referral' as const,
    }),
  ]),
  interpretation: 'This official-source snapshot describes published service coverage at the verification date. It does not test current reachability or decide registration, availability, ownership, safety, or maliciousness.',
});

const DISCOVERY_LIMITATION = 'IANA discovery is available, but no suffix-specific query, encoding, or parser behaviour is fixture-verified.';
const FIXTURE_LIMITATION = 'Synthetic fixtures verify the current parser profile; they do not prove current live-registry reachability, policy, or field publication.';
const ES_ACCESS_LIMITATION = 'The registry WHOIS service requires advance source-IP authorisation. A failed or unavailable query is not evidence that the domain is unregistered.';
const SWITCH_ACCESS_LIMITATION = 'The registry directs public domain searches to its official lookup. Its non-standard-port Domain Check is not integrated, and IANA publishes no RDAP service. Missing registry data is not evidence that the domain is unregistered.';
const VN_ACCESS_LIMITATION = 'IANA publishes no domain WHOIS or RDAP service for this suffix. The official browser lookup is not integrated, and missing registry data is not evidence that the domain is unregistered.';
const UK_TRANSITION_LIMITATION = 'Synthetic fixtures verify the documented sectioned port-43 response while that WHOIS service is phased out. RDAP remains the preferred registry source, and fixture coverage does not prove current reachability or field publication.';
const MY_ACCESS_LIMITATION = 'Synthetic fixtures verify the current parser profile. The registry limits public WHOIS use, prohibits abusive high-volume automation, and states that a missing record is not proof of availability; WHOISleuth retains bounded request controls and authority-aware interpretation. IANA publishes no RDAP bootstrap service for this suffix.';
const NO_IANA_MACHINE_SERVICE_LIMITATION = 'IANA publishes no domain WHOIS or RDAP service for this suffix. Missing registry data is not evidence that the domain is unregistered.';
const RDAP_ONLY_MACHINE_SERVICE_LIMITATION = 'IANA publishes an RDAP bootstrap service but no domain WHOIS referral for this suffix. Missing WHOIS data is contextual only and is not evidence that the domain is unregistered.';
const SHARED_WHOIS_NO_RDAP_LIMITATION = 'Synthetic fixture reuse is limited to an exact shared IANA WHOIS service. IANA publishes no RDAP bootstrap service for this suffix, and missing registry data is not evidence that the domain is unregistered.';
const WHOIS_ONLY_FIXTURE_LIMITATION = 'Synthetic fixtures verify the current WHOIS parser profile. IANA publishes no RDAP bootstrap service for this suffix, and missing registry data is not evidence that the domain is unregistered.';
const NEGATIVE_ONLY_FIXTURE_LIMITATION = 'Synthetic fixtures verify only the authoritative no-record dialect; registered-field compatibility is not claimed, and fixture coverage does not prove current live-registry reachability or policy.';
const WHOIS_ONLY_NEGATIVE_FIXTURE_LIMITATION = 'Synthetic fixtures verify only the authoritative WHOIS no-record dialect; registered-field compatibility is not claimed, IANA publishes no RDAP bootstrap service, and missing registry data is not evidence that the domain is unregistered.';
const UNVERIFIED_WHOIS_REFERRAL_LIMITATION = 'IANA publishes a domain WHOIS referral, but its response behaviour is not fixture-verified. A failed, restricted, prohibited, reserved, or otherwise inconclusive response is not evidence that the domain is unregistered, and IANA publishes no RDAP bootstrap service for this suffix.';
const UNVERIFIED_WHOIS_WITH_RDAP_LIMITATION = 'IANA publishes domain WHOIS and RDAP discovery, but the WHOIS response behaviour is not fixture-verified. A failed, restricted, prohibited, reserved, or otherwise inconclusive WHOIS response is not evidence that the domain is unregistered; RDAP remains separately attributed.';
const NORID_CLOSED_SUFFIX_LIMITATION = 'The registry has not opened this suffix for registrations, and IANA publishes no domain WHOIS or RDAP service. Missing registry data is contextual only and must not be interpreted as a live availability result.';
const MIL_ACCESS_LIMITATION = 'IANA publishes no public domain WHOIS or RDAP service for this sponsored suffix. Missing registry data is contextual only and is not evidence that a name is unregistered or available.';
const ARPA_ACCESS_LIMITATION = 'This infrastructure suffix is not ordinary public registration space. IANA publishes WHOIS metadata but no RDAP bootstrap service, and missing or non-domain-shaped data must not be interpreted as registration availability.';
const VERSION_15_NO_IANA_MACHINE_SERVICE_SUFFIXES = Object.freeze([
  'ao', 'az', 'bb', 'bd', 'bs', 'bt', 'bz', 'cd', 'cg', 'ck',
  'cu', 'cw', 'dj', 'eg', 'et', 'fk', 'gm', 'gu', 'jo', 'kh',
]);
const VERSION_16_NO_IANA_MACHINE_SERVICE_SUFFIXES = Object.freeze([
  'aq', 'er', 'ga', 'gb', 'gw', 'jm', 'km', 'kp', 'kw', 'lc',
  'lk', 'lr', 'mh', 'mp', 'mt', 'mv', 'ne', 'ni', 'np', 'nr',
  'pa', 'ps', 'py', 'sl', 'sv', 'sz', 'tj', 'tt', 'va',
  'xn--54b7fta0cc', 'xn--fzc2c9e2c', 'xn--node', 'xn--xkc2al3hye2a', 'zw',
]);
const VERSION_19_NO_IANA_MACHINE_SERVICE_SUFFIXES = Object.freeze([
  'xn--mgbai9azgqp6j', 'xn--mgbayh7gpa', 'xn--mgbc0a9azcg',
  'xn--mgbpl2fh', 'xn--wgbh1c',
]);
const VERSION_19_RDAP_ONLY_SUFFIXES = Object.freeze(['na', 'pn']);
const VERSION_20_FIXTURE_SUFFIXES = Object.freeze([
  'as', 'bm', 'cm', 'cv', 'cx', 'ec', 'fm', 'fo', 'gd', 'gy',
  'hn', 'ht', 'ky', 'lb', 'mg', 'ml', 'ms', 'mu', 'ng', 'pw',
  'rw', 'sd', 'sr', 'ss', 'to',
]);
const VERSION_21_STANDARD_SUFFIXES = Object.freeze([
  'bf', 'dm', 'fj', 'kn', 'ly', 'mr', 'pe', 'pg', 'qa',
  'st', 'sx', 'sy', 'tv', 'ug', 'uz', 'ws', 'ye', 'zm',
]);
const VERSION_21_CONTACT_SUFFIXES = Object.freeze(['mw', 'tz', 've']);
const VERSION_21_RDAP_SUFFIXES = Object.freeze([
  'fj', 'kg', 'ly', 'pg', 'tv', 'tz', 'uz', 'vg', 'ye', 'zm',
]);
const VERSION_21_NEGATIVE_ONLY_SUFFIXES = Object.freeze(['nc', 'vg']);
const VERSION_22_NEGATIVE_ONLY_SUFFIXES = Object.freeze([
  'ag', 'aw', 'ax', 'bi', 'bn', 'ci', 'gh', 'gn', 'gs',
  'im', 'ki', 'ma', 'mz', 'nf', 'pr', 'sc', 'sh', 'sn',
  'so', 'tc', 'td', 'tg', 'tm', 'vu', 'xn--j1amh',
  'xn--mgbah1a3hjkrd', 'xn--ogbpf8fl',
]);
const VERSION_22_RDAP_SUFFIXES = Object.freeze(['gs', 'nf', 'pr', 'sc', 'sn']);
const VERSION_23_NEGATIVE_ONLY_SUFFIXES = Object.freeze(['bj', 'do']);
const VERSION_23_UNVERIFIED_REFERRAL_SUFFIXES = Object.freeze([
  'bo', 'bw', 'cf', 'ge', 'gp', 'gq', 'hm', 'iq', 'pf', 'sb',
  'sm', 'tk', 'tl', 'uy', 'vi', 'xn--90ae', 'xn--l1acc',
  'xn--mgbtx2b', 'xn--wgbl6a', 'xn--ygbi2ammx',
]);
const VERSION_23_RDAP_SUFFIXES = Object.freeze(['vi']);
const VERSION_24_PROMOTED_SUFFIXES = Object.freeze([
  'xn--90ae', 'xn--l1acc', 'xn--wgbl6a',
]);
const CURRENT_UNVERIFIED_REFERRAL_SUFFIXES = Object.freeze(
  VERSION_23_UNVERIFIED_REFERRAL_SUFFIXES.filter(
    (suffix) => !VERSION_24_PROMOTED_SUFFIXES.includes(suffix),
  ),
);
const REVIEWED_NO_RDAP_SUFFIXES = Object.freeze([
  'ac', 'ae', 'af', 'am', 'at', 'be', 'bg', 'by', 'cl', 'cn',
  'co', 'de', 'dk', 'ee', 'eu', 'gi', 'gt', 'hk', 'hr',
  'hu', 'ie', 'il', 'io', 'ir', 'it', 'jp', 'kz', 'la',
  'lt', 'lu', 'lv', 'md', 'me', 'mk', 'mo', 'mx', 'my',
  'nz', 'pk', 'pt', 'ro', 'rs', 'ru', 'sa', 'se', 'sk', 'su',
  'tn', 'tr', 'us', 'vc', 'xn--2scrj9c',
  'xn--3hcrj9c', 'xn--45br5cyl', 'xn--45brj9c', 'xn--80ao21a',
  'xn--90a3ac', 'xn--90ais', 'xn--d1alf', 'xn--e1a4c',
  'xn--fiqs8s', 'xn--fiqz9s', 'xn--fpcrj9c3d', 'xn--gecrj9c',
  'xn--h2breg3eve', 'xn--h2brj9c', 'xn--h2brj9c8c', 'xn--j6w193g',
  'xn--kprw13d', 'xn--mix891f', 'xn--p1ai', 'xn--q7ce6a',
  'xn--qxa6a', 'xn--rvc1e0am3e', 'xn--s9brj9c',
  'xn--xkc2dl3a5ee0h', 'xn--y9a3aq',
]);
const REVIEWED_NO_RDAP_SUFFIX_SET = new Set(REVIEWED_NO_RDAP_SUFFIXES);
const VERSION_27_RDAP_ONLY_GENERIC_SUFFIXES = Object.freeze([
  'app', 'boo', 'channel', 'dad', 'day', 'dev', 'esq', 'foo', 'how', 'info',
  'ing', 'meme', 'mov', 'new', 'nexus', 'page', 'phd', 'prof', 'rsvp', 'soy',
  'web', 'xn--q9jyb4c', 'zip',
]);
const NO_IANA_MACHINE_SERVICE_SUFFIXES = Object.freeze([
  ...VERSION_15_NO_IANA_MACHINE_SERVICE_SUFFIXES,
  ...VERSION_16_NO_IANA_MACHINE_SERVICE_SUFFIXES,
  ...VERSION_19_NO_IANA_MACHINE_SERVICE_SUFFIXES,
]);

export const IANA_TLD_RECORD_PREFIX = 'https://www.iana.org/domains/root/db/';

export function rootRecord(suffix: string): string {
  return `${IANA_TLD_RECORD_PREFIX}${suffix}.html`;
}

// Frozen with their owning profiles. Public readers return independent copies.
const REGISTERED_ONLY = ['registered'];
const BOTH_RESPONSES = ['registered', 'not_found'];

function freezeCapability(capability: RegistryCapability): Readonly<RegistryCapability> {
  Object.freeze(capability.suffixes);
  Object.freeze(capability.fixtureScenarios);
  Object.freeze(capability.verificationFiles);
  Object.freeze(capability.documentationUrls);
  return Object.freeze(capability);
}

const DEFAULT_CAPABILITY = freezeCapability({
  id: 'iana-generic',
  suffixes: [],
  registryClass: 'unknown',
  rdapDiscovery: 'iana-bootstrap',
  whoisDiscovery: 'iana-referral',
  whoisQueryProfile: 'plain-domain',
  whoisQueryScope: 'first-referral',
  whoisEncodingProfile: 'utf-8',
  whoisParserProfile: 'generic-colon',
  whoisAccessProfile: 'iana-referral',
  rdapAccessProfile: 'iana-bootstrap',
  coverageState: 'discovery_only',
  fixtureScenarios: ['registered', 'not_found', 'rate_limited'],
  verificationFiles: ['fixtures/whois-registry-fixtures.mts'],
  documentationUrls: [],
  officialLookupUrl: null,
  limitation: DISCOVERY_LIMITATION,
});

const EXPLICIT_CAPABILITY_SEEDS: RegistryCapabilitySeed[] = [
  {
    id: 'generic-rdap-only-documented',
    suffixes: [...VERSION_27_RDAP_ONLY_GENERIC_SUFFIXES],
    registryClass: 'generic',
    whoisParserProfile: 'generic-colon',
    fixtureScenarios: [],
    coverageState: 'access_documented',
    whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'iana-bootstrap',
    verificationFiles: [],
    documentationUrls: VERSION_27_RDAP_ONLY_GENERIC_SUFFIXES.map(rootRecord),
    limitation: RDAP_ONLY_MACHINE_SERVICE_LIMITATION,
  },
  {
    id: 'nic-ar-colon', suffixes: ['ar'], registryClass: 'country-code',
    whoisParserProfile: 'nic-ar-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://nic.ar/index.php/en/whois',
      rootRecord('ar'),
    ],
  },
  {
    id: 'nic-at-colon', suffixes: ['at'], registryClass: 'country-code',
    whoisParserProfile: 'nic-at-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.nic.at/en/my-at-domain/domain-search/whois',
      rootRecord('at'),
    ],
  },
  {
    id: 'eligibility-contact', suffixes: ['au'], registryClass: 'country-code',
    whoisParserProfile: 'eligibility-contact', fixtureScenarios: REGISTERED_ONLY,
  },
  {
    id: 'dns-belgium-sectioned', suffixes: ['be'], registryClass: 'country-code',
    whoisParserProfile: 'sectioned-registrar-and-nameservers', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.dnsbelgium.be/en/our-role/registry-registrar-registrant',
      rootRecord('be'),
    ],
  },
  {
    id: 'register-bg-sectioned', suffixes: ['bg'], registryClass: 'country-code',
    whoisParserProfile: 'register-bg-sectioned', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.register.bg/',
      rootRecord('bg'),
    ],
  },
  {
    id: 'imena-bg-idn-sectioned', suffixes: ['xn--90ae'], registryClass: 'country-code',
    whoisQueryProfile: 'registry-domain-unicode',
    whoisParserProfile: 'register-bg-sectioned', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--90ae')],
    limitation: WHOIS_ONLY_FIXTURE_LIMITATION,
  },
  {
    id: 'registro-br-colon', suffixes: ['br'], registryClass: 'country-code',
    whoisParserProfile: 'registro-br-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://registro.br/tecnologia/ferramentas/whois/',
      rootRecord('br'),
    ],
  },
  {
    id: 'cira-colon', suffixes: ['ca'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.cira.ca/en/ca-domains/whois/',
      rootRecord('ca'),
    ],
  },
  {
    id: 'nic-chile-colon', suffixes: ['cl'], registryClass: 'country-code',
    whoisParserProfile: 'nic-chile-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.nic.cl/normativa/politica-publicacion-de-datos-cl.pdf',
      rootRecord('cl'),
    ],
  },
  {
    id: 'switch-policy-restricted', suffixes: ['ch', 'li'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'registry-policy-restricted',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [
      'https://www.nic.ch/whois/',
      'https://www.nic.ch/whois/domaincheck/',
      rootRecord('ch'),
      rootRecord('li'),
    ],
    officialLookupUrl: 'https://www.nic.ch/whois/',
    limitation: SWITCH_ACCESS_LIMITATION,
  },
  {
    id: 'aeda-colon', suffixes: ['ae'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [rootRecord('ae')],
  },
  {
    id: 'identity-digital-colon-ai', suffixes: ['ai'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [rootRecord('ai')],
  },
  {
    id: 'amnic-sectioned', suffixes: ['am', 'xn--y9a3aq'], registryClass: 'country-code',
    whoisParserProfile: 'amnic-sectioned', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.amnic.net/',
      rootRecord('am'),
      rootRecord('xn--y9a3aq'),
    ],
  },
  {
    id: 'no-iana-machine-service-al', suffixes: ['al'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord('al')],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  },
  ...NO_IANA_MACHINE_SERVICE_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `no-iana-machine-service-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord(suffix)],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  })),
  ...VERSION_19_RDAP_ONLY_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-rdap-only-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'iana-bootstrap', verificationFiles: [],
    documentationUrls: [rootRecord(suffix)],
    limitation: RDAP_ONLY_MACHINE_SERVICE_LIMITATION,
  })),
  {
    id: 'no-iana-machine-service-xn--mgbcpq6gpa1a', suffixes: ['xn--mgbcpq6gpa1a'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'iana-bootstrap', verificationFiles: [],
    documentationUrls: [rootRecord('xn--mgbcpq6gpa1a')],
    limitation: RDAP_ONLY_MACHINE_SERVICE_LIMITATION,
  },
  ...VERSION_20_FIXTURE_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-cc-colon-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon',
    fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [rootRecord(suffix)],
  })),
  ...VERSION_21_STANDARD_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-cc-colon-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon',
    fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: VERSION_21_RDAP_SUFFIXES.includes(suffix)
      ? 'iana-bootstrap'
      : 'no-iana-service',
    documentationUrls: [rootRecord(suffix)],
    limitation: VERSION_21_RDAP_SUFFIXES.includes(suffix)
      ? FIXTURE_LIMITATION
      : WHOIS_ONLY_FIXTURE_LIMITATION,
  })),
  {
    id: 'qatar-idn-colon', suffixes: ['xn--wgbl6a'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--wgbl6a')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  ...VERSION_21_CONTACT_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-cc-contact-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'contact-indirection',
    fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: VERSION_21_RDAP_SUFFIXES.includes(suffix)
      ? 'iana-bootstrap'
      : 'no-iana-service',
    documentationUrls: [rootRecord(suffix)],
    limitation: VERSION_21_RDAP_SUFFIXES.includes(suffix)
      ? FIXTURE_LIMITATION
      : WHOIS_ONLY_FIXTURE_LIMITATION,
  })),
  {
    id: 'internetstiftelsen-nu-colon', suffixes: ['nu'], registryClass: 'country-code',
    whoisParserProfile: 'internetstiftelsen-colon', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('nu')],
    limitation: WHOIS_ONLY_FIXTURE_LIMITATION,
  },
  {
    id: 'nic-kg-sectioned', suffixes: ['kg'], registryClass: 'country-code',
    whoisParserProfile: 'nic-kg-sectioned', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [rootRecord('kg')],
  },
  ...VERSION_21_NEGATIVE_ONLY_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-cc-negative-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'generic-colon',
    fixtureScenarios: ['not_found'],
    rdapAccessProfile: VERSION_21_RDAP_SUFFIXES.includes(suffix)
      ? 'iana-bootstrap'
      : 'no-iana-service',
    documentationUrls: [rootRecord(suffix)],
    limitation: VERSION_21_RDAP_SUFFIXES.includes(suffix)
      ? NEGATIVE_ONLY_FIXTURE_LIMITATION
      : WHOIS_ONLY_NEGATIVE_FIXTURE_LIMITATION,
  })),
  ...VERSION_22_NEGATIVE_ONLY_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-cc-negative-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'generic-colon',
    fixtureScenarios: ['not_found'],
    rdapAccessProfile: VERSION_22_RDAP_SUFFIXES.includes(suffix)
      ? 'iana-bootstrap'
      : 'no-iana-service',
    documentationUrls: [rootRecord(suffix)],
    limitation: VERSION_22_RDAP_SUFFIXES.includes(suffix)
      ? NEGATIVE_ONLY_FIXTURE_LIMITATION
      : WHOIS_ONLY_NEGATIVE_FIXTURE_LIMITATION,
  })),
  ...VERSION_23_NEGATIVE_ONLY_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-cc-negative-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'generic-colon',
    fixtureScenarios: ['not_found'],
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord(suffix)],
    limitation: WHOIS_ONLY_NEGATIVE_FIXTURE_LIMITATION,
  })),
  ...CURRENT_UNVERIFIED_REFERRAL_SUFFIXES.map((suffix): RegistryCapabilitySeed => ({
    id: `iana-referral-unverified-${suffix}`,
    suffixes: [suffix],
    registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'iana-referral',
    rdapAccessProfile: VERSION_23_RDAP_SUFFIXES.includes(suffix)
      ? 'iana-bootstrap'
      : 'no-iana-service',
    verificationFiles: [],
    documentationUrls: [rootRecord(suffix)],
    limitation: VERSION_23_RDAP_SUFFIXES.includes(suffix)
      ? UNVERIFIED_WHOIS_WITH_RDAP_LIMITATION
      : UNVERIFIED_WHOIS_REFERRAL_LIMITATION,
  })),
  {
    id: 'no-iana-machine-service-ba', suffixes: ['ba'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord('ba')],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  },
  {
    id: 'cctld-by-colon', suffixes: ['by', 'xn--90ais'], registryClass: 'country-code',
    whoisParserProfile: 'cctld-by-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://cctld.by/',
      rootRecord('by'),
      rootRecord('xn--90ais'),
    ],
  },
  {
    id: 'registry-co-colon', suffixes: ['co'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [rootRecord('co')],
  },
  {
    id: 'no-iana-machine-service-cy', suffixes: ['cy'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord('cy')],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  },
  {
    id: 'no-iana-machine-service-gr', suffixes: ['gr', 'xn--qxam'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [
      rootRecord('gr'),
      rootRecord('xn--qxam'),
    ],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  },
  {
    id: 'hkirc-sectioned', suffixes: ['hk', 'xn--j6w193g'], registryClass: 'country-code',
    whoisParserProfile: 'hkirc-sectioned', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.hkirc.hk/',
      rootRecord('hk'),
      rootRecord('xn--j6w193g'),
    ],
  },
  {
    id: 'irnic-handle-blocks', suffixes: ['ir'], registryClass: 'country-code',
    whoisParserProfile: 'irnic-handle-blocks', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://www.nic.ir/', rootRecord('ir')],
  },
  {
    id: 'kenic-colon', suffixes: ['ke'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://kenic.or.ke/', rootRecord('ke')],
  },
  {
    id: 'nic-kz-dot-leader', suffixes: ['kz', 'xn--80ao21a'], registryClass: 'country-code',
    whoisParserProfile: 'nic-kz-dot-leader', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://nic.kz/',
      rootRecord('kz'),
      rootRecord('xn--80ao21a'),
    ],
  },
  {
    id: 'dns-lu-hyphenated', suffixes: ['lu'], registryClass: 'country-code',
    whoisParserProfile: 'dns-lu-hyphenated', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://www.dns.lu/', rootRecord('lu')],
  },
  {
    id: 'nic-md-colon', suffixes: ['md'], registryClass: 'country-code',
    whoisParserProfile: 'nic-md-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://nic.md/', rootRecord('md')],
  },
  {
    id: 'identity-digital-colon-me', suffixes: ['me'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [rootRecord('me')],
  },
  {
    id: 'identity-digital-colon-mn', suffixes: ['mn', 'xn--l1acc'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [
      rootRecord('mn'),
      rootRecord('xn--l1acc'),
    ],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'nic-pk-colon', suffixes: ['pk'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://www.pknic.net.pk/', rootRecord('pk')],
  },
  {
    id: 'nic-sa-colon', suffixes: ['sa'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://nic.sa/', rootRecord('sa')],
  },
  {
    id: 'thnic-holder-colon', suffixes: ['th', 'xn--o3cw4h'], registryClass: 'country-code',
    whoisParserProfile: 'thnic-holder-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.thnic.co.th/',
      rootRecord('th'),
      rootRecord('xn--o3cw4h'),
    ],
  },
  {
    id: 'ati-tn-dot-leader', suffixes: ['tn'], registryClass: 'country-code',
    whoisParserProfile: 'ati-tn-dot-leader', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://www.ati.tn/', rootRecord('tn')],
  },
  {
    id: 'nic-io-colon', suffixes: ['io', 'ac'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      rootRecord('io'),
      rootRecord('ac'),
    ],
  },
  {
    id: 'nic-af-colon', suffixes: ['af'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: ['https://nic.af/', rootRecord('af')],
  },
  {
    id: 'no-iana-machine-service-ph', suffixes: ['ph'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord('ph')],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  },
  {
    id: 'no-iana-machine-service-za', suffixes: ['za'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord('za')],
    limitation: NO_IANA_MACHINE_SERVICE_LIMITATION,
  },
  {
    id: 'cnnic-colon', suffixes: ['cn', 'xn--fiqs8s', 'xn--fiqz9s'], registryClass: 'country-code',
    whoisParserProfile: 'cnnic-roid-and-lifecycle', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www2.cnnic.cn/2/3/index.html',
      rootRecord('cn'),
      rootRecord('xn--fiqs8s'),
      rootRecord('xn--fiqz9s'),
    ],
  },
  {
    id: 'ustld-colon', suffixes: ['us'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.about.us/faqs',
      rootRecord('us'),
    ],
  },
  {
    id: 'fred-contact-indirection', suffixes: ['cz'], registryClass: 'country-code',
    whoisParserProfile: 'fred-contact-indirection', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.nic.cz/whois/',
      rootRecord('cz'),
    ],
  },
  {
    id: 'denic-domain-ace', suffixes: ['de'], registryClass: 'country-code',
    whoisQueryProfile: 'denic-domain-ace', whoisParserProfile: 'alternate-labels',
    fixtureScenarios: REGISTERED_ONLY,
  },
  {
    id: 'punktum-sectioned', suffixes: ['dk'], registryClass: 'country-code',
    whoisParserProfile: 'punktum-domain-dns-and-hostname', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://punktum.dk/en/articles/additional-services',
      rootRecord('dk'),
    ],
  },
  {
    id: 'educause-indented', suffixes: ['edu'], registryClass: 'sponsored',
    whoisParserProfile: 'indented-contact-blocks', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('edu')],
    limitation: WHOIS_ONLY_FIXTURE_LIMITATION,
  },
  {
    id: 'no-iana-machine-service-mil', suffixes: ['mil'], registryClass: 'sponsored',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [rootRecord('mil')],
    limitation: MIL_ACCESS_LIMITATION,
  },
  {
    id: 'iana-infrastructure-arpa', suffixes: ['arpa'], registryClass: 'infrastructure',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', rdapAccessProfile: 'no-iana-service',
    verificationFiles: [],
    documentationUrls: [
      rootRecord('arpa'),
      'https://www.iana.org/domains/arpa',
    ],
    limitation: ARPA_ACCESS_LIMITATION,
  },
  {
    id: 'eif-sectioned', suffixes: ['ee'], registryClass: 'country-code',
    whoisParserProfile: 'eif-sectioned', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.internet.ee/domains/whois-terms-and-conditions',
      'https://www.internet.ee/registrar-portal/help-and-info/eif-s-information-systems-and-technical-conditions',
      rootRecord('ee'),
    ],
  },
  {
    id: 'source-ip-authorized-whois', suffixes: ['es'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'source-ip-authorization-required',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [
      'https://www.dominios.es/es',
      rootRecord('es'),
      'https://www.dominios.es/es/sobre-dominios/valores-anadidos/whois-43',
    ],
    officialLookupUrl: 'https://www.dominios.es/es',
    limitation: ES_ACCESS_LIMITATION,
  },
  {
    id: 'eurid-sectioned', suffixes: ['eu', 'xn--e1a4c', 'xn--qxa6a'], registryClass: 'country-code',
    whoisParserProfile: 'sectioned-registrar-and-nameservers', fixtureScenarios: ['registered', 'not_found', 'malformed'],
    documentationUrls: [
      'https://eurid.eu/en/knowledge-centre/rules-for-eu-domains/',
      'https://eurid.eu/d/22380/whois_policy_en.pdf',
      rootRecord('eu'),
      rootRecord('xn--e1a4c'),
      rootRecord('xn--qxa6a'),
    ],
  },
  {
    id: 'gt-no-iana-service', suffixes: ['gt'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [
      'https://www.gt/sitio/',
      rootRecord('gt'),
    ],
    officialLookupUrl: 'https://www.gt/sitio/',
    limitation: 'IANA publishes no RDAP service or domain WHOIS service for this suffix. WHOISleuth does not automate the registry website.',
  },
  {
    id: 'carnet-icann-colon', suffixes: ['hr'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://domene.hr/en/portal/home',
      rootRecord('hr'),
    ],
  },
  {
    id: 'iszt-minimal-colon', suffixes: ['hu'], registryClass: 'country-code',
    whoisParserProfile: 'iszt-minimal-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.domain.hu/domain-search/',
      rootRecord('hu'),
    ],
  },
  {
    id: 'weare-ie-colon', suffixes: ['ie'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.weare.ie/wp-content/uploads/2023/12/WHOIS-Services-Policy-2023.pdf',
      rootRecord('ie'),
    ],
  },
  {
    id: 'nixi-colon', suffixes: ['in'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.registry.in/policies',
      rootRecord('in'),
    ],
  },
  {
    id: 'nixi-idn-colon', suffixes: [
      'xn--2scrj9c',
      'xn--3hcrj9c',
      'xn--45br5cyl',
      'xn--45brj9c',
      'xn--fpcrj9c3d',
      'xn--gecrj9c',
      'xn--h2breg3eve',
      'xn--h2brj9c',
      'xn--h2brj9c8c',
      'xn--rvc1e0am3e',
      'xn--s9brj9c',
      'xn--xkc2dl3a5ee0h',
    ], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.registry.in/policies',
      rootRecord('xn--2scrj9c'),
      rootRecord('xn--3hcrj9c'),
      rootRecord('xn--45br5cyl'),
      rootRecord('xn--45brj9c'),
      rootRecord('xn--fpcrj9c3d'),
      rootRecord('xn--gecrj9c'),
      rootRecord('xn--h2breg3eve'),
      rootRecord('xn--h2brj9c'),
      rootRecord('xn--h2brj9c8c'),
      rootRecord('xn--rvc1e0am3e'),
      rootRecord('xn--s9brj9c'),
      rootRecord('xn--xkc2dl3a5ee0h'),
    ],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'pandi-colon', suffixes: ['id'], registryClass: 'country-code',
    whoisParserProfile: 'pandi-domain-id-and-sponsor', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://pandi.id/public/files/2024/9/kebijakan-umum-nama-domain-versi-7-0-bilingual-1727681641.pdf',
      rootRecord('id'),
    ],
  },
  {
    id: 'isoc-il-colon', suffixes: ['il'], registryClass: 'country-code',
    whoisParserProfile: 'isoc-validity-and-multiword-status', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://en.isoc.org.il/whois',
      rootRecord('il'),
    ],
  },
  {
    id: 'isnic-handle-blocks', suffixes: ['is'], registryClass: 'country-code',
    whoisParserProfile: 'isnic-handle-blocks', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.isnic.is/en/about/copyright',
      rootRecord('is'),
    ],
  },
  {
    id: 'alternate-labels', suffixes: ['it'], registryClass: 'country-code',
    whoisParserProfile: 'alternate-labels-and-bare-nameservers', fixtureScenarios: REGISTERED_ONLY,
  },
  {
    id: 'bracketed-bilingual', suffixes: ['jp'], registryClass: 'country-code',
    whoisQueryProfile: 'jprs-domain-english', whoisParserProfile: 'bracketed-bilingual',
    fixtureScenarios: REGISTERED_ONLY,
  },
  {
    id: 'fi-dot-leader', suffixes: ['fi'], registryClass: 'country-code',
    whoisParserProfile: 'dot-leader', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.traficom.fi/en/fi-domains/point-contact-and-contact-channels/whois-shows-public-information-domain-name',
      rootRecord('fi'),
    ],
  },
  {
    id: 'dot-leader', suffixes: ['kr', 'xn--3e0b707e'], registryClass: 'country-code',
    whoisParserProfile: 'dot-leader', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      rootRecord('kr'),
      rootRecord('xn--3e0b707e'),
    ],
  },
  {
    id: 'domreg-lt-colon', suffixes: ['lt'], registryClass: 'country-code',
    whoisParserProfile: 'domreg-lt-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.domreg.lt/en/faq/for-domain-registrants/how-to-access-public-information-on-domains/',
      rootRecord('lt'),
    ],
  },
  {
    id: 'nic-lv-sectioned', suffixes: ['lv'], registryClass: 'country-code',
    whoisParserProfile: 'nic-lv-sectioned', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.nic.lv/whois?lang=en',
      rootRecord('lv'),
    ],
  },
  {
    id: 'registry-mx-colon', suffixes: ['mx'], registryClass: 'country-code',
    whoisParserProfile: 'contact-blocks-and-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.dominios.mx/whois/',
      rootRecord('mx'),
    ],
  },
  {
    id: 'mynic-colon', suffixes: ['my'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://mynic.my/WHOIS',
      rootRecord('my'),
    ],
    limitation: MY_ACCESS_LIMITATION,
  },
  {
    id: 'norid-dot-leader', suffixes: ['no'], registryClass: 'country-code',
    whoisParserProfile: 'norid-handle-dot-leader', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://teknisk.norid.no/uploads/2018/08/Whois_DAS_Interface_Specification.10e1.pdf',
      'https://www.norid.no/en/domeneoppslag/',
      rootRecord('no'),
    ],
  },
  {
    id: 'norid-closed-no-iana-service', suffixes: ['bv', 'sj'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [
      'https://www.norid.no/en/omnorid/',
      'https://www.norid.no/en/omnorid/toppdomenet-bv/',
      rootRecord('bv'),
      rootRecord('sj'),
    ],
    limitation: NORID_CLOSED_SUFFIX_LIMITATION,
  },
  {
    id: 'sidn-sectioned', suffixes: ['nl'], registryClass: 'country-code',
    whoisParserProfile: 'sidn-sectioned', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.sidn.nl/en/nl-domain-name/looking-up-a-domain-name',
      rootRecord('nl'),
    ],
  },
  {
    id: 'afnic-colon', suffixes: ['fr', 'pm', 're', 'tf', 'wf', 'yt'], registryClass: 'country-code',
    whoisParserProfile: 'afnic-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.afnic.fr/en/domain-names-and-support/everything-there-is-to-know-about-domain-names/find-a-domain-name-or-a-holder-using-whois/',
      rootRecord('fr'),
      rootRecord('pm'),
      rootRecord('re'),
      rootRecord('tf'),
      rootRecord('wf'),
      rootRecord('yt'),
    ],
  },
  {
    id: 'structured-underscore', suffixes: ['nz'], registryClass: 'country-code',
    whoisParserProfile: 'structured-underscore',
    fixtureScenarios: ['registered', 'not_found', 'rate_limited', 'restricted'],
    documentationUrls: [
      'https://docs.internetnz.nz/whois/',
      rootRecord('nz'),
    ],
  },
  {
    id: 'nask-sectioned', suffixes: ['pl'], registryClass: 'country-code',
    whoisParserProfile: 'nask-sectioned', fixtureScenarios: ['registered', 'malformed'],
    documentationUrls: [
      'https://www.dns.pl/en/whois',
      rootRecord('pl'),
    ],
  },
  {
    id: 'dns-pt-colon', suffixes: ['pt'], registryClass: 'country-code',
    whoisParserProfile: 'dns-pt-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.dns.pt/fotos/editor2/pt_registration_rules_apos_consulta.pdf',
      rootRecord('pt'),
    ],
  },
  {
    id: 'rotld-colon', suffixes: ['ro'], registryClass: 'country-code',
    whoisParserProfile: 'rotld-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.rotld.ro/reguli-de-inregistrare/',
      rootRecord('ro'),
    ],
  },
  {
    id: 'rnids-colon', suffixes: ['rs', 'xn--90a3ac'], registryClass: 'country-code',
    whoisParserProfile: 'rnids-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.rnids.rs/en/domain-names',
      rootRecord('rs'),
      rootRecord('xn--90a3ac'),
    ],
  },
  {
    id: 'tci-colon', suffixes: ['ru', 'su', 'xn--p1ai'], registryClass: 'country-code',
    whoisParserProfile: 'tci-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://cctld.ru/en/service/whois/',
      rootRecord('ru'),
      rootRecord('su'),
      rootRecord('xn--p1ai'),
    ],
  },
  {
    id: 'internetstiftelsen-colon', suffixes: ['se'], registryClass: 'country-code',
    whoisParserProfile: 'internetstiftelsen-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://internetstiftelsen.se/domaner/registrera-ett-domannamn/regler-och-beskrivning-av-domannamnssokningar/',
      rootRecord('se'),
    ],
  },
  {
    id: 'sgnic-colon', suffixes: ['sg', 'xn--clchc0ea0b2g2a9gcd', 'xn--yfro4i67o'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.sgnic.sg/docs/default-source/policies-and-agreements/whois-policy.pdf',
      'https://www.sgnic.sg/faq/being-a-registrar',
      rootRecord('sg'),
      rootRecord('xn--clchc0ea0b2g2a9gcd'),
      rootRecord('xn--yfro4i67o'),
    ],
  },
  {
    id: 'register-si-colon', suffixes: ['si'], registryClass: 'country-code',
    whoisParserProfile: 'register-si-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://www.register.si/en/disclosure-of-information-about-a-si-domain-holder/',
      rootRecord('si'),
    ],
  },
  {
    id: 'sk-nic-colon', suffixes: ['sk'], registryClass: 'country-code',
    whoisParserProfile: 'sk-nic-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      'https://sk-nic.sk/en/faq-en/general/',
      rootRecord('sk'),
    ],
  },
  {
    id: 'prefixed-dot-leader', suffixes: ['tr'], registryClass: 'country-code',
    whoisParserProfile: 'prefixed-dot-leader-and-bare-nameservers', fixtureScenarios: REGISTERED_ONLY,
  },
  {
    id: 'twnic-colon', suffixes: ['tw', 'xn--kpry57d'], registryClass: 'country-code',
    whoisParserProfile: 'twnic-record-dates-and-provider', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.twnic.tw/dnservice/policy/?lang=en',
      rootRecord('tw'),
      rootRecord('xn--kpry57d'),
    ],
  },
  {
    id: 'twnic-no-rdap-colon', suffixes: ['xn--kprw13d'], registryClass: 'country-code',
    whoisParserProfile: 'twnic-record-dates-and-provider', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.twnic.tw/dnservice/policy/?lang=en',
      rootRecord('xn--kprw13d'),
    ],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'hostmaster-ua-colon', suffixes: ['ua'], registryClass: 'country-code',
    whoisParserProfile: 'hostmaster-ua-colon', fixtureScenarios: REGISTERED_ONLY,
    documentationUrls: [
      'https://www.hostmaster.ua/policy/Reglament_UA_1.0_EN.pdf',
      rootRecord('ua'),
    ],
  },
  {
    id: 'sectioned-registry-response', suffixes: ['uk'], registryClass: 'country-code',
    whoisParserProfile: 'indented-section-values-and-bare-nameservers',
    fixtureScenarios: ['registered', 'not_found', 'malformed'],
    documentationUrls: [
      'https://registrars.nominet.uk/uk-namespace/registration-and-domain-management/query-tools/whois/',
      'https://registrars.nominet.uk/uk-namespace/registration-and-domain-management/query-tools/whois/whois-basic-instructions/',
      'https://registrars.nominet.uk/uk-namespace/registration-and-domain-management/query-tools/whois/whois-detailed-instructions/',
      'https://registrars.nominet.uk/uk-namespace/registration-and-domain-management/acceptable-use-policy/',
    ],
    limitation: UK_TRANSITION_LIMITATION,
  },
  {
    id: 'identity-digital-shared-colon', suffixes: ['gi', 'vc'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      rootRecord('gi'),
      rootRecord('vc'),
    ],
  },
  {
    id: 'mediaserv-object-colon', suffixes: ['gf', 'mq'], registryClass: 'country-code',
    whoisParserProfile: 'mediaserv-object-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      rootRecord('gf'),
      rootRecord('mq'),
    ],
  },
  {
    id: 'marnet-contact-indirection', suffixes: ['mk', 'xn--d1alf'], registryClass: 'country-code',
    whoisParserProfile: 'fred-contact-indirection', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      rootRecord('mk'),
      rootRecord('xn--d1alf'),
    ],
  },
  {
    id: 'monic-minimal-colon', suffixes: ['mo', 'xn--mix891f'], registryClass: 'country-code',
    whoisParserProfile: 'monic-minimal-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      rootRecord('mo'),
      rootRecord('xn--mix891f'),
    ],
  },
  {
    id: 'lanic-icann-colon', suffixes: ['la', 'xn--q7ce6a'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [
      rootRecord('la'),
      rootRecord('xn--q7ce6a'),
    ],
  },
  {
    id: 'andorra-rdds-colon', suffixes: ['ad'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [rootRecord('ad')],
  },
  {
    id: 'nic-bh-icann-colon', suffixes: ['bh'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'iana-bootstrap',
    documentationUrls: [rootRecord('bh')],
  },
  {
    id: 'cc-registry-colon', suffixes: ['cc'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [rootRecord('cc')],
  },
  {
    id: 'nic-cr-contact-indirection', suffixes: ['cr'], registryClass: 'country-code',
    whoisParserProfile: 'fred-contact-indirection', fixtureScenarios: BOTH_RESPONSES,
    documentationUrls: [rootRecord('cr')],
  },
  {
    id: 'nic-dz-colon', suffixes: ['dz'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('dz')],
  },
  {
    id: 'channel-islands-sectioned', suffixes: ['gg', 'je'], registryClass: 'country-code',
    whoisParserProfile: 'indented-section-values-and-bare-nameservers',
    fixtureScenarios: BOTH_RESPONSES, rdapAccessProfile: 'no-iana-service',
    documentationUrls: [
      rootRecord('gg'),
      rootRecord('je'),
    ],
  },
  {
    id: 'nic-gl-colon', suffixes: ['gl'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('gl')],
  },
  {
    id: 'lsnic-contact-indirection', suffixes: ['ls'], registryClass: 'country-code',
    whoisParserProfile: 'fred-contact-indirection', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('ls')],
  },
  {
    id: 'nic-mc-colon', suffixes: ['mc'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('mc')],
  },
  {
    id: 'mm-registry-colon', suffixes: ['mm'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('mm')],
  },
  {
    id: 'aeda-idn-colon', suffixes: ['xn--mgbaam7a8h'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--mgbaam7a8h')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'ati-tn-idn-dot-leader', suffixes: ['xn--pgbs0dh'], registryClass: 'country-code',
    whoisParserProfile: 'ati-tn-dot-leader', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--pgbs0dh')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'isoc-il-idn-colon', suffixes: ['xn--4dbrk0ce'], registryClass: 'country-code',
    whoisParserProfile: 'isoc-validity-and-multiword-status', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--4dbrk0ce')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'mynic-idn-colon', suffixes: ['xn--mgbx4cd0ab'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--mgbx4cd0ab')],
    limitation: `${MY_ACCESS_LIMITATION} ${SHARED_WHOIS_NO_RDAP_LIMITATION}`,
  },
  {
    id: 'nic-dz-idn-colon', suffixes: ['xn--lgbbat1ad8j'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--lgbbat1ad8j')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'irnic-idn-handle-blocks', suffixes: ['xn--mgba3a4f16a'], registryClass: 'country-code',
    whoisParserProfile: 'irnic-handle-blocks', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--mgba3a4f16a')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'nic-sa-idn-colon', suffixes: ['xn--mgberp4a5d4ar'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: REGISTERED_ONLY,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [rootRecord('xn--mgberp4a5d4ar')],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'nixi-arabic-colon',
    suffixes: ['xn--mgbbh1a', 'xn--mgbbh1a71e', 'xn--mgbgu82a'],
    registryClass: 'country-code', whoisParserProfile: 'icann-style-colon',
    fixtureScenarios: REGISTERED_ONLY, rdapAccessProfile: 'no-iana-service',
    documentationUrls: [
      rootRecord('xn--mgbbh1a'),
      rootRecord('xn--mgbbh1a71e'),
      rootRecord('xn--mgbgu82a'),
    ],
    limitation: SHARED_WHOIS_NO_RDAP_LIMITATION,
  },
  {
    id: 'om-registry-colon', suffixes: ['om', 'xn--mgb9awbf'], registryClass: 'country-code',
    whoisParserProfile: 'icann-style-colon', fixtureScenarios: BOTH_RESPONSES,
    rdapAccessProfile: 'no-iana-service',
    documentationUrls: [
      rootRecord('om'),
      rootRecord('xn--mgb9awbf'),
    ],
  },
  {
    id: 'no-iana-registry-service', suffixes: ['vn'], registryClass: 'country-code',
    whoisParserProfile: 'generic-colon', fixtureScenarios: [],
    coverageState: 'access_documented', whoisAccessProfile: 'no-iana-service',
    rdapAccessProfile: 'no-iana-service', verificationFiles: [],
    documentationUrls: [
      rootRecord('vn'),
      'https://whois.vnnic.vn/',
    ],
    officialLookupUrl: 'https://whois.vnnic.vn/',
    limitation: VN_ACCESS_LIMITATION,
  },
];

function resolvedSeedRdapAccessProfile(entry: RegistryCapabilitySeed): RdapAccessProfile {
  const declared = entry.rdapAccessProfile || 'iana-bootstrap';
  const resolved = new Set(entry.suffixes.map((suffix) => (
    REVIEWED_NO_RDAP_SUFFIX_SET.has(suffix) ? 'no-iana-service' : declared
  )));
  if (resolved.size !== 1) {
    throw new Error(`Registry capability ${entry.id} mixes RDAP access profiles and must be split by suffix.`);
  }
  return [...resolved][0] as RdapAccessProfile;
}

const EXPLICIT_CAPABILITIES = EXPLICIT_CAPABILITY_SEEDS.map((entry) => {
  const rdapAccessProfile = resolvedSeedRdapAccessProfile(entry);
  return freezeCapability({
    ...entry,
    rdapDiscovery: 'iana-bootstrap',
    whoisDiscovery: 'iana-referral',
    whoisQueryProfile: entry.whoisQueryProfile || 'plain-domain',
    whoisQueryScope: 'first-referral',
    whoisEncodingProfile: 'utf-8',
    whoisAccessProfile: entry.whoisAccessProfile || 'iana-referral',
    rdapAccessProfile,
    coverageState: entry.coverageState || 'fixture_verified',
    verificationFiles: entry.verificationFiles || ['fixtures/whois-registry-fixtures.mts'],
    documentationUrls: entry.documentationUrls || [],
    officialLookupUrl: entry.officialLookupUrl || null,
    limitation: entry.limitation || (rdapAccessProfile === 'no-iana-service'
      ? WHOIS_ONLY_FIXTURE_LIMITATION
      : FIXTURE_LIMITATION),
  } as RegistryCapability);
});

const CAPABILITY_BY_SUFFIX = new Map<string, Readonly<RegistryCapability>>();
for (const capability of EXPLICIT_CAPABILITIES) {
  for (const suffix of capability.suffixes) {
    if (CAPABILITY_BY_SUFFIX.has(suffix)) throw new Error(`Duplicate registry capability suffix: ${suffix}`);
    CAPABILITY_BY_SUFFIX.set(suffix, capability);
  }
}

export {
  REGISTRY_CAPABILITIES_VERSION,
  MAX_CAPABILITY_INPUT_LENGTH,
  REVIEWED_NO_RDAP_SUFFIXES,
  VERSION_27_RDAP_ONLY_GENERIC_SUFFIXES,
  REGISTRY_STANDARDS_COVERAGE_SNAPSHOT,
  DEFAULT_CAPABILITY,
  EXPLICIT_CAPABILITIES,
  CAPABILITY_BY_SUFFIX,
};
export type {
  RdapAccessProfile,
  RegistryCapability,
  RegistryCompatibilityRow,
  RegistryStandardsCoverageSnapshot,
  WhoisAccessProfile,
  WhoisQueryProfile,
};
