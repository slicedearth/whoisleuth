// Saved answers for the commands that collect. Each answer goes in at the lowest boundary that a collector offers, so the run
// still goes through the request, the reader, the review and the formatter of the command. Nothing here opens a connection.

import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { CliDependencies } from '../cli/runner-types.mts';
import { dnssecChainExample } from '../fixtures/dnssec-chain-example.mts';
import { KEV_SOURCE_URL } from '../lib/cisa-kev-source.mts';
import { searchCertificateTransparency } from '../lib/ct-search.mts';
import { validateDnssecChain } from '../lib/dnssec-chain-validation.mts';
import { checkDomainPosture } from '../lib/domain-posture.mts';
import { collectPeeringDirectory } from '../lib/peering-directory.mts';
import { collectResolverComparison } from '../lib/resolver-comparison.mts';
import type { safeFetch, safeFetchDetailed } from '../lib/safe-fetch.mts';
import { collectMailTransportReview, normalizeSmtpReply } from '../lib/smtp-transport-review.mts';
import { collectTlsIntelligence } from '../lib/tls-intelligence.mts';
import { collectWebArchiveHistory } from '../lib/web-archive-history.mts';
import { fetchHomepage } from '../lib/website-enrichment.mts';

/** What every source answers: with records, without any, or not at all. */
export const NETWORK_ANSWERS = ['answers', 'empty', 'fails'] as const;
export type NetworkAnswer = typeof NETWORK_ANSWERS[number];

const ADDRESS = '93.184.216.34';
const SERVERS = ['ns1.example.net', 'ns2.example.net'];

const certificate = {
  subject: { CN: 'example.test', O: 'Example organisation' }, issuer: { CN: 'Example issuing CA' }, subjectaltname: 'DNS:example.test, DNS:www.example.test',
  serialNumber: '00A1B2C3', valid_from: 'Oct  1 00:00:00 2026 GMT', valid_to: 'Dec 30 00:00:00 2026 GMT',
  fingerprint256: Array.from({ length: 32 }, () => 'AA').join(':'), bits: 2048, ca: false,
};
/** A finished handshake, as the TLS collector reads it from a socket. */
class ExampleTlsSocket extends EventEmitter {
  remoteAddress = ADDRESS;
  alpnProtocol = 'h2';
  authorized = true;
  authorizationError = null;
  getPeerCertificate() { return certificate; }
  getProtocol() { return 'TLSv1.3'; }
  getCipher() { return { name: 'TLS_AES_256_GCM_SHA384', standardName: 'TLS_AES_256_GCM_SHA384', version: 'TLSv1.3' }; }
  getEphemeralKeyInfo() { return { type: 'ECDH', name: 'X25519', size: 253 }; }
  destroy() { return this; }
}

const DNS_TYPES = { A: [1, '192.0.2.1'], AAAA: [28, '2001:db8::1'] } as const;
/** The JSON answer of a public resolver. Without records it has no authority either, so it does not show that none exist. */
function resolverAnswer(url: URL, hasRecords: boolean): unknown {
  const name = `${url.searchParams.get('name')}.`, [type, data] = DNS_TYPES[url.searchParams.get('type') as keyof typeof DNS_TYPES];
  return { Status: 0, TC: false, RA: true, AD: false, CD: false, Question: [{ name, type }], Answer: hasRecords ? [{ name, type, TTL: 300, data }] : [] };
}
const PUBLISHER = {
  certificates: [
    { id: 1, name_value: 'example.test\nwww.example.test', common_name: 'example.test', issuer_name: 'CN=Example CA', serial_number: 'a1', not_before: '2026-01-01T00:00:00', not_after: '2026-12-01T00:00:00', entry_timestamp: '2026-01-02T00:00:00' },
    { id: 2, name_value: 'login.example.test', common_name: 'login.example.test', issuer_name: 'CN=Example CA', serial_number: 'a2', not_before: '2026-02-01T00:00:00', not_after: '2026-12-01T00:00:00', entry_timestamp: '2026-02-02T00:00:00' },
  ],
  network: { id: 123, asn: 64496, name: 'Example research network', info_scope: 'Regional', policy_general: 'Selective', status: 'ok', updated: '2026-09-01T00:00:00.000Z',
    poc_set: [{ email: 'private@example.test' }], notes: 'private note' },
  exploited: { catalogVersion: '2026.11.03', dateReleased: '2026-11-03T08:00:00.000Z', count: 2, vulnerabilities: [{ cveID: 'CVE-2026-0001' }, { cveID: 'CVE-2026-0002' }] },
};
const PAGE = '<!doctype html><html lang="en"><head><title>Example service</title></head><body><p>Example</p></body></html>';

/** Collectors that answer from the examples above. Without `network`, a run that collects anything is recorded in `refused`. */
export function behaviourCollectors(repositoryRoot: string, now: string, network?: NetworkAnswer): Readonly<{ dependencies: CliDependencies; refused: readonly string[]; attempted: ReadonlySet<string> }> {
  const attempted = new Set<string>(), refused: string[] = [], time = () => now, hasRecords = network === 'answers';
  const answer = <T,>(source: string, value: () => T): T => {
    attempted.add(source);
    if (!network) { refused.push(source); throw new Error(`This run must not collect ${source}.`); }
    if (network === 'fails') throw new TypeError('The example source is unavailable.');
    return value();
  };
  const fetchJson: typeof safeFetch = async url => answer(new URL(url).hostname, () => {
    const address = new URL(url), { hostname } = address;
    if (hostname === 'crt.sh') return Response.json(hasRecords ? PUBLISHER.certificates : []);
    if (hostname === 'www.peeringdb.com') return Response.json({ data: hasRecords ? [PUBLISHER.network] : [] });
    if (hostname === 'web.archive.org') return Response.json(hasRecords ? [['timestamp', 'statuscode'], address.searchParams.get('limit') === '1' ? ['20120304050607', '200'] : ['20260901000000', '-']] : []);
    if (hostname === 'data.iana.org') return Response.json({}, { status: hasRecords ? 200 : 503 });
    return Response.json(resolverAnswer(address, hasRecords));
  });
  const publisher: typeof safeFetchDetailed = async url => answer(url, () => {
    if (url !== KEV_SOURCE_URL) throw new TypeError('The example publisher has no other source.');
    // Without its records, the later edition only seems to remove everything that was listed before.
    const body = hasRecords ? PUBLISHER.exploited : { ...PUBLISHER.exploited, count: 1, vulnerabilities: [{ cveID: 'CVE-2026-0002' }] };
    return { response: Response.json(body), requestedUrl: url, finalUrl: url, redirected: false, redirectCount: 0, redirectLimitReached: false, hops: [], durationMs: 1 };
  });
  const records = <T,>(source: string, value: T) => async () => answer(source, () => hasRecords ? [value].flat() : []);
  const chain = () => dnssecChainExample(now);
  const exchange = async (query: Buffer) => answer('DNSSEC records', () => hasRecords ? chain().exchange(query) : Promise.reject(Object.assign(new Error('The example resolver timed out.'), { code: 'ETIMEOUT' })));
  const session = { exchange, now: () => 0 };
  return {
    refused, attempted,
    dependencies: {
      runUnifiedLookup: async target => {
        const saved = JSON.parse(await readFile(path.join(repositoryRoot, 'test/fixtures/cli-lookup-v3.json'), 'utf8'));
        const result = { rdap: saved.rdap, whois: saved.whois, availability: { ...saved.availability, domain: target.value }, diagnostics: saved.diagnostics };
        // Both registry sources stopped early here, so the state stays unknown and is no evidence of an available name.
        return answer('a Lookup', () => hasRecords ? result : { rdap: { parsed: {} }, whois: { parsed: {} }, availability: { domain: target.value, applicable: true, state: 'inconclusive' },
          diagnostics: { rdap: { status: 'partial', observedAt: now }, whois: { status: 'error', observedAt: now } } });
      },
      safeFetch: fetchJson,
      sourcePublisherFetch: publisher,
      resolvePublicAddresses: async () => answer('public addresses', () => hasRecords ? [{ address: ADDRESS, family: 4 }] : []),
      whoisQuery: async () => answer('WHOIS', () => hasRecords ? 'refer: whois.example.net\n' : ''),
      searchCertificateTransparency: keyword => searchCertificateTransparency(keyword, { fetcher: fetchJson, delay: async () => {} }),
      collectPeeringDirectory: (asn, options) => collectPeeringDirectory(asn, options, { fetch: fetchJson, now: time }),
      collectResolverComparison: (host, resolvers, options) => collectResolverComparison(host, resolvers, options, { fetch: fetchJson, now: time }),
      collectWebArchiveHistory: (domain, options) => collectWebArchiveHistory(domain, options, { fetch: fetchJson, now: time }),
      checkDomainPosture: (domain, options) => checkDomainPosture(domain, options, {
        resolveTxt: async name => answer('TXT records', () => !hasRecords ? [] : name === domain ? [['v=spf1 -all']] : name === `_dmarc.${domain}` ? [['v=DMARC1; p=reject; rua=mailto:reports@example.test']] : []),
        resolveMx: records('MX records', { priority: 10, exchange: 'mail.example.net' }),
        resolveNs: records('NS records', SERVERS),
        resolveCaa: records('CAA records', { critical: 0, issue: 'ca.example.net' }),
        fetchRdapRecord: async () => answer('RDAP', () => ({ fetchedAt: now, parsed: { domain, nameservers: hasRecords ? SERVERS : [], nameserversTruncated: false, dnssec: hasRecords ? 'Signed' : 'Unsigned',
          statuses: hasRecords ? ['client transfer prohibited'] : [], statusesTruncated: false, serverTruncated: false, dsData: hasRecords ? [{ keyTag: 12345 }] : [], dsDataTruncated: false } })) as never,
        fetchMtaStsPolicy: async () => answer('an MTA-STS policy', () => ({ text: 'version: STSv1\nmode: enforce\nmx: mail.example.net\nmax_age: 86400\n', contentType: 'text/plain', error: null })),
        now: () => new Date(now), setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds), clearTimer: timer => clearTimeout(timer as NodeJS.Timeout),
      }),
      fetchHomepage: domain => fetchHomepage(domain, { fetcher: async () => answer('a page', () => new Response(hasRecords ? PAGE : 'Not found', { status: hasRecords ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8', 'strict-transport-security': 'max-age=31536000' } })) }),
      collectTlsIntelligence: hostname => collectTlsIntelligence(hostname, {
        resolveAddresses: async () => answer('public addresses', () => hasRecords ? [{ address: ADDRESS, family: 4 }] : []),
        connect: (_options, connected) => { const socket = new ExampleTlsSocket(); queueMicrotask(connected); return socket; },
        checkServerIdentity: () => undefined, observedAt: time, now: () => Date.parse(now),
      }),
      validateDnssecChain: input => validateDnssecChain({ ...input, sessionOptions: session }),
      collectMailTransportReview: (input, options) => collectMailTransportReview(input, options, {
        dnsSessionOptions: session, now: () => 0, observedAt: time,
        resolveHost: async () => answer('a mail host', () => ({ addresses: hasRecords ? [{ address: ADDRESS, family: 4 }] : [], aliases: [] })),
        collectTlsaEvidence: async () => ({ state: 'not_published', recordCount: 0, signatureState: 'validated', dane: null, limitations: [] }),
        probe: async ({ address }) => ({ connectedAddress: address, greeting: normalizeSmtpReply(['220 mail.example.test ESMTP']), ehlo: normalizeSmtpReply(['250-mail.example.test', '250 PIPELINING']), capabilities: ['PIPELINING'],
          starttlsAdvertised: false, starttlsReply: null, starttlsState: 'not_advertised', tls: null, bytesRead: 80, lineCount: 3 }),
      }),
    },
  };
}
