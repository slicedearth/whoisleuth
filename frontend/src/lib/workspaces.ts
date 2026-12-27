export type NavigationIcon =
  | 'analysis'
  | 'lookup'
  | 'discover'
  | 'bulk'
  | 'case'
  | 'inbox'
  | 'watchlist'
  | 'network'
  | 'tls'
  | 'tracker'
  | 'timeline'
  | 'rules'
  | 'brand'
  | 'registry'
  | 'page';

export type NavigationItem = {
  href: string;
  label: string;
  detail: string;
  icon: NavigationIcon;
  keywords: readonly string[];
  opensInNewTab?: true;
  activeQuery?: Readonly<{
    name: string;
    values: readonly string[];
    defaultValue?: string;
  }>;
};

export type NavigationGroup = Readonly<{
  label: 'Start' | 'Investigate' | 'Respond' | 'Assure';
  items: readonly NavigationItem[];
}>;

export const dashboard = {
  href: '/dashboard',
  label: 'Dashboard',
  detail: 'Start or resume work across the three analyst jobs',
  icon: 'analysis',
  keywords: ['home', 'start', 'console', 'saved work'],
} satisfies NavigationItem;

export const lookupNavigation = {
    href: '/lookup',
    label: 'Lookup',
    detail: 'Check one domain, IP address, or ASN',
    icon: 'lookup',
    keywords: ['whois', 'rdap', 'dns', 'tls', 'http'],
  } satisfies NavigationItem;

export const discoverNavigation = {
    href: '/discover',
    label: 'Discover',
    detail: 'Find domain candidates related to a brand',
    icon: 'discover',
    keywords: ['lookalike', 'typosquat', 'certificate', 'ct', 'candidate'],
  } satisfies NavigationItem;

export const bulkNavigation = {
    href: '/bulk',
    label: 'Bulk',
    detail: 'Compare and prioritise a list of domains',
    icon: 'bulk',
    keywords: ['batch', 'list', 'scan', 'triage'],
  } satisfies NavigationItem;

export const monitorNavigation = {
    href: '/monitor',
    label: 'Review inbox',
    detail: 'Review changes, evidence gaps and due follow-ups',
    icon: 'inbox',
    keywords: ['respond', 'case', 'response', 'campaign', 'follow-up', 'inbox'],
    activeQuery: {
      name: 'view',
      values: ['inbox', 'cases', 'campaigns', 'relationships'],
      defaultValue: 'inbox',
    },
  } satisfies NavigationItem;

export const casesNavigation = {
  href: '/cases',
  label: 'Cases',
  detail: 'Review evidence, record decisions, and prepare responses',
  icon: 'case',
  keywords: ['case', 'evidence', 'response', 'report', 'closure'],
} satisfies NavigationItem;

export const monitorAssuranceNavigation = {
    href: '/monitor?view=watchlists',
    label: 'Monitoring',
    detail: 'Manage watchlists, change history and controls',
    icon: 'watchlist',
    keywords: ['assure', 'monitoring', 'watchlist', 'timeline', 'history', 'change', 'rules', 'controls'],
    activeQuery: {
      name: 'view',
      values: ['certificates', 'timeline', 'watchlists', 'rules'],
    },
  } satisfies NavigationItem;

export const monitorViewNavigation = [
  { group: 'Respond', views: [
    { view: 'inbox', icon: 'inbox', label: 'Inbox', detail: monitorNavigation.detail },
    { view: 'campaigns', icon: 'tracker', label: 'Campaigns', detail: 'Review linked domains and campaign evidence' },
    { view: 'relationships', icon: 'network', label: 'Relationships', detail: 'Review connections between saved observations' },
  ] },
  { group: 'Assure', views: [
    { view: 'timeline', icon: 'timeline', label: 'Timeline', detail: 'Compare recorded monitoring observations' },
    { view: 'certificates', icon: 'tls', label: 'Certificates', detail: 'Review certificate expectations and changes' },
    { view: 'watchlists', icon: 'watchlist', label: 'Watchlists', detail: 'Manage targets and deliberate monitoring checks' },
    { view: 'rules', icon: 'rules', label: 'Custom rules', detail: 'Manage browser-local review rules' },
  ] },
] as const;

export const brandsNavigation = {
    href: '/brands',
    label: 'Brands',
    detail: 'Review owned-domain profiles, dependencies, and controls',
    icon: 'brand',
    keywords: ['profile', 'official', 'trusted', 'allowlist', 'baseline'],
  } satisfies NavigationItem;

export const toolNavigation = [
  lookupNavigation,
  discoverNavigation,
  bulkNavigation,
  casesNavigation,
  monitorNavigation,
  brandsNavigation,
];

export const referenceResources = [
  {
    href: '/registry-support',
    label: 'Registry support',
    detail: 'See tested lookup support and known limits for domain endings',
    icon: 'registry',
    keywords: ['tld', 'cctld', 'gtld', 'coverage', 'suffix'],
  },
] satisfies NavigationItem[];

export const publicHomepage = {
  href: '/',
  label: 'Overview',
  detail: 'Public product overview',
  icon: 'page',
  keywords: ['home', 'public', 'overview'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicDemo = {
  href: '/demo',
  label: 'Demo',
  detail: 'Explore fictional example evidence',
  icon: 'page',
  keywords: ['public', 'sample', 'fictional', 'preview', 'synthetic'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicResourcesPage = {
  href: '/resources',
  label: 'Resources',
  detail: 'Practical guides and technical terms',
  icon: 'page',
  keywords: ['learn', 'guide', 'help', 'documentation', 'glossary', 'faq', 'library', 'rdap', 'whois', 'dns', 'tls', 'evidence'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicCli = {
  href: '/cli',
  label: 'CLI',
  detail: 'Install and use the command-line package',
  icon: 'page',
  keywords: ['public', 'command line', 'terminal', 'package', 'help'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicCliCommands = {
  href: '/cli/commands',
  label: 'CLI commands',
  detail: 'Searchable reference for every command',
  icon: 'page',
  keywords: ['public', 'command line', 'terminal', 'reference', 'options', 'flags'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicMethodology = {
  href: '/methodology',
  label: 'Methodology',
  detail: 'Evidence and interpretation rules',
  icon: 'page',
  keywords: ['public', 'methods', 'evidence', 'provenance', 'limits'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicCoverage = {
  href: '/coverage',
  label: 'Coverage',
  detail: 'Implemented capabilities and source support',
  icon: 'page',
  keywords: ['public', 'capability', 'sources', 'availability', 'support'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicExamples = {
  href: '/examples',
  label: 'Examples',
  detail: 'Fictional command and export outputs',
  icon: 'page',
  keywords: ['public', 'sample', 'output', 'json', 'markdown'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicLinkInspector = {
  href: '/link-inspector',
  label: 'Link Inspector',
  detail: 'Review pasted links locally without opening their destinations',
  icon: 'page',
  keywords: ['public', 'offline', 'link', 'message', 'hostname', 'no login'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicPrivacy = {
  href: '/privacy',
  label: 'Privacy',
  detail: 'Collection, storage, retention, and third-party processing',
  icon: 'page',
  keywords: ['public', 'policy', 'data', 'browser', 'storage'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicTerms = {
  href: '/terms',
  label: 'Terms',
  detail: 'Acceptable use and service limitations',
  icon: 'page',
  keywords: ['public', 'policy', 'conditions', 'acceptable use'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicRequestPolicy = {
  href: '/request-policy',
  label: 'Request policy',
  detail: 'Bounded request, automation, and provider rules',
  icon: 'page',
  keywords: ['public', 'requests', 'network', 'automation', 'providers'],
  opensInNewTab: true,
} satisfies NavigationItem;

const publicContact = {
  href: '/contact',
  label: 'Contact',
  detail: 'Prepare an email to the appropriate contact',
  icon: 'page',
  keywords: ['public', 'support', 'message', 'feedback'],
  opensInNewTab: true,
} satisfies NavigationItem;

export const publicPrimaryNavigation = [publicDemo, publicResourcesPage, publicCli] as const;
export const publicReferenceNavigation = [publicCliCommands, publicMethodology, publicCoverage, publicExamples, publicLinkInspector] as const;
export const publicPolicyNavigation = [publicPrivacy, publicTerms, publicRequestPolicy, publicContact] as const;
export const publicSiteNavigation = [
  publicHomepage,
  ...publicPrimaryNavigation,
  ...publicReferenceNavigation,
  ...publicPolicyNavigation,
] as const;

export const publicHeaderNavigation = publicPrimaryNavigation;
export const publicFooterNavigation = publicPolicyNavigation;
export const publicReferenceSectionNavigation = [publicResourcesPage, publicCli, ...publicReferenceNavigation] as const;
export const publicResourceHubNavigation = [publicCli, ...publicReferenceNavigation] as const;
export const publicCommandNavigation = [
  publicHomepage,
  ...publicPrimaryNavigation,
  ...publicReferenceNavigation,
  ...publicPolicyNavigation,
] as const;
export const publicResources = [
  publicResourcesPage,
  { ...publicHomepage, label: 'Public homepage' },
] as const;

export function publicReferenceSection(pathname: string) {
  if (pathname === publicCli.href || pathname.startsWith(`${publicCli.href}/`)) return publicCli;
  return pathname === publicResourcesPage.href || pathname.startsWith(`${publicResourcesPage.href}/`)
    || publicReferenceNavigation.some((item) => item.href === pathname) ? publicResourcesPage : null;
}

export const consoleNavigationGroups: readonly NavigationGroup[] = [
  {
    label: 'Start',
    items: [dashboard],
  },
  {
    label: 'Investigate',
    items: [lookupNavigation, discoverNavigation, bulkNavigation],
  },
  {
    label: 'Respond',
    items: [casesNavigation, monitorNavigation],
  },
  {
    label: 'Assure',
    items: [monitorAssuranceNavigation, brandsNavigation],
  },
];

export const consoleNavigation = consoleNavigationGroups.flatMap((group) => group.items);
export const referenceNavigation: readonly NavigationItem[] = [...referenceResources, ...publicResources];
export const protectedDestinations = [...consoleNavigation, ...referenceResources];

export function isNavigationItemActive(item: NavigationItem, currentUrl: Readonly<Pick<URL, 'origin' | 'pathname'>> & { searchParams: Pick<URLSearchParams, 'get'> }): boolean {
  const destination = new URL(item.href, currentUrl.origin);
  if (destination.pathname !== currentUrl.pathname) return false;
  if (item.activeQuery) {
    const requestedValue = currentUrl.searchParams.get(item.activeQuery.name);
    const knownValue = requestedValue === null || consoleNavigation.some((candidate) => {
      const candidateDestination = new URL(candidate.href, currentUrl.origin);
      const candidateQuery = candidate.activeQuery;
      if (!candidateQuery) return false;
      return candidateDestination.pathname === currentUrl.pathname
        && candidateQuery.name === item.activeQuery?.name
        && candidateQuery.values.includes(requestedValue);
    });
    const value = requestedValue === null || !knownValue
      ? item.activeQuery.defaultValue ?? requestedValue ?? ''
      : requestedValue;
    return item.activeQuery.values.includes(value);
  }
  if (!destination.search) return true;
  return [...destination.searchParams].every(([name, value]) => currentUrl.searchParams.get(name) === value);
}

export function isProtectedDestination(currentUrl: Readonly<Pick<URL, 'origin' | 'pathname'>>): boolean {
  return protectedDestinations.some((item) => (
    new URL(item.href, currentUrl.origin).pathname === currentUrl.pathname
  ));
}

export function protectedReturnTarget(requested: string | null, origin: string): string {
  const fallback = dashboard.href;
  if (!requested || requested.length > 4_096 || !requested.startsWith('/')
    || requested.startsWith('//') || /[\\\u0000-\u0020\u007f]/u.test(requested)) return fallback;
  try {
    const destination = new URL(requested, origin);
    const pathname = requested.split(/[?#]/u, 1)[0];
    if (destination.origin !== origin || destination.pathname !== pathname
      || !isProtectedDestination(destination)) return fallback;
    // Each destination already validates its own query and fragment state.
    // Sign-in confines the redirect; it must not duplicate those page contracts.
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return fallback;
  }
}
