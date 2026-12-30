import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import { buildRegistryInsights } from '../lib/registry-insights.mts';

// Shared deterministic Lookup fixtures for design and interaction specifications.

const INTELLIGENCE_CAPABILITIES = {
  version: 1,
  runtime: 'express',
  authoritative: true,
  features: [
    { id: 'lookup', status: 'supported', execution: 'hosted', scanModes: ['fast', 'deep'] },
    { id: 'urlscan_search', status: 'supported', execution: 'hosted', scanModes: ['deep'] },
    { id: 'urlhaus_host', status: 'supported', execution: 'hosted', scanModes: ['deep'] },
    { id: 'threatfox_domain_ioc', status: 'supported', execution: 'hosted', scanModes: ['deep'] },
  ],
  controls: null,
  limitations: [],
};


function sectionedLookupFixture(domain: string, nameservers = [`ns1.${domain}`, `ns2.${domain}`]) {
  const rdapParsed = { domain, nameservers, entitiesByRole: {}, lifecycle: { updatedDateIso: '2026-06-10T00:00:00.000Z' } };
  // The published route is written from this contact, so it stays only while the registrar's answer names the domain.
  const abuse = { roles: ['abuse'], name: 'Registrar abuse desk', email: 'abuse@example.test', emails: ['abuse@example.test'], abuseContactOf: 'publisher' };
  const registrarRdapParsed = { domain, entitiesByRole: { abuse: [abuse] }, abuse };
  return {
    query: domain, type: 'domain', registrableDomain: domain,
    availability: {
      state: 'registered', confidence: 'high', domain,
      source: 'rdap', domainAgeDays: 2_385, expiresInDays: 158,
      createdDateIso: '2020-01-02T00:00:00.000Z',
      expiryDateIso: '2027-01-02T00:00:00.000Z',
      registrar: { name: 'Fixture Registrar LLC' },
      nameservers,
      dns: {
        status: 'partial', source: 'dns', scanMode: 'deep', complete: false, truncated: false,
        records: { a: ['192.0.2.10'], aaaa: [], cname: [], ns: [`ns1.${domain}`], mx: [], spf: [], dmarc: [], caa: [] },
        diagnostics: { cname: { status: 'error', error: 'resolver timed out' } },
      },
      http: {
        version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z', scanMode: 'deep', source: 'http',
        durationMs: 100, complete: true, truncated: false, limitations: [], diagnostics: {},
        requestUrl: `https://${domain}/`, finalUrl: `https://www.${domain}/home`, transportSecurity: 'https',
        redirectCount: 1, redirectLimitReached: false, crossOriginRedirect: false, httpsDowngrade: false,
        redirects: [{ status: 301, from: `https://${domain}/`, to: `https://www.${domain}/home`, queryOmitted: true }], attempts: [],
        response: {
          status: 200, contentType: 'text/html', contentLanguage: null, server: null,
          declaredContentLength: null, capturedBodyBytes: 1024, bodyInspected: true, bodyTruncated: false,
          bodyHash: null, securityHeaders: {},
        },
      },
    },
    reverseDns: {
      version: 1, status: 'success', source: 'reverse_dns',
      observedAt: '2026-07-13T00:00:00.000Z', scanMode: 'deep',
      durationMs: 8, complete: true, truncated: false,
      limitations: ['PTR context does not prove hosting control.'],
      diagnostics: { ptr: { status: 'success', count: 1 } },
      records: { ptr: [`edge.${domain}`] },
    },
    rdap: {
      upstreamStatus: 200,
      parsed: rdapParsed,
      registrarRdap: {
        status: 'success',
        endpoint: `https://registrar.example.test/domain/${domain}`,
        fetchedAt: '2026-07-13T00:00:00.000Z',
        parsed: registrarRdapParsed,
      },
    },
    whois: { parsed: {}, chain: [] },
    diagnostics: {
      rdap: { status: 'success', endpoint: 'https://rdap.example.test', registrar: { status: 'success' } },
      whois: { status: 'complete', authoritativeHop: 'whois.registry.example.test' },
      availability: { status: 'complete' },
      reverseDns: { status: 'success' },
    },
    registryInsights: {
      version: 1,
      lifecycle: {
        stage: 'registered',
        label: 'Registered',
        rawStatuses: ['active', 'client transfer prohibited'],
        locks: { client: true, server: false },
      },
      publications: [
        { source: 'registry_rdap', state: 'complete' },
        { source: 'whois', state: 'complete' },
      ],
      contactDisclosure: {
        registryRdap: { state: 'redacted' },
        whois: { state: 'unavailable' },
      },
      abuseRouting: buildRegistryInsights({ rdapParsed, registrarRdapParsed }).abuseRouting,
    },
  };
}

const LONG_LOOKUP_SUBJECT = `customer-service-${'n'.repeat(39)}.example`;
const LONG_NAMESERVERS = Array.from({ length: 4 }, (_, index) => `ns${index + 1}.${'resolver-'.repeat(5)}${index + 1}.example.net`);

/** Four long name servers from both registration sources, which disagree on the registrar. One value and one row fill many lines on a phone. */
function longLookupFixture() {
  const result = sectionedLookupFixture(LONG_LOOKUP_SUBJECT, LONG_NAMESERVERS);
  Object.assign(result.rdap.parsed, { registrar: { name: 'Fixture Registrar LLC' } });
  return { ...result, whois: {
    parsed: { domainName: LONG_LOOKUP_SUBJECT, registrar: 'Another Registrar Pty Ltd', nameservers: LONG_NAMESERVERS, contactsByRole: {} }, chain: [],
  } };
}

async function expectLookupTargetAligned(page: Page, selector: string): Promise<void> {
  await expect.poll(async () => page.locator(selector).evaluate((target) => {
    const targetTop = target.getBoundingClientRect().top;
    const targetDocumentTop = targetTop + window.scrollY;
    const scrollMarginTop = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const maximumScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const expectedScroll = Math.min(Math.max(0, targetDocumentTop - scrollMarginTop), maximumScroll);
    return Math.abs(window.scrollY - expectedScroll);
  }), {
    message: `${selector} should settle at its configured scroll anchor`,
    timeout: 5_000,
  }).toBeLessThanOrEqual(2);
}

export {
  INTELLIGENCE_CAPABILITIES,
  LONG_LOOKUP_SUBJECT,
  LONG_NAMESERVERS,
  expectLookupTargetAligned,
  longLookupFixture,
  sectionedLookupFixture,
};
