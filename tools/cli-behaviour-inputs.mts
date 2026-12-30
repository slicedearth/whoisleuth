// Input files for the behaviour runs. They start from the files of the contract runs and add what the other commands read.

import { generateKeyPairSync } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { signEvidencePackage } from '../cli/evidence-signing.mts';
import { writeSourceCache } from '../cli/source-cache.mts';
import { selectedDkimExample } from '../fixtures/dkim-verification-example.mts';
import { dnssecChainExample } from '../fixtures/dnssec-chain-example.mts';
import { parseKevSource } from '../lib/cisa-kev-source.mts';
import { buildDomainControlManifest } from '../lib/domain-control-manifest.mts';
import { prepareRetainedSourceData } from '../lib/retained-source-data.mts';
import { writeContractInputs } from './cli-contract-runs.mts';

const AT = '2026-11-01T00:00:00.000Z', CREATED = '2024-03-01T00:00:00.000Z';
const FILES: Readonly<Record<string, string>> = {
  'archived-workspace.json': 'case-lifecycle/workspace-archive-v5-public.json',
  'case-pack.json': 'case-lifecycle/cli-case-pack-v2-case-v24-current.json',
  'expired-manifest.json': 'domain-control-manifest-v3.json',
  'findings.json': 'external-observation-interchange/external-findings-v5.json',
  'indicators.json': 'extracted-domain-lifecycle/managed-indicator-set-v1.json',
  'response-packet.json': 'case-lifecycle/case-response-packet-v8.json',
};

const lookup = (domain: string, more: object = {}) => ({ schema: 'whoisleuth.cli.lookup', version: 1, generatedAt: AT, mode: 'deep', type: 'domain', query: domain, registrableDomain: domain,
  diagnostics: { rdap: { status: 'success', observedAt: AT }, whois: { status: 'skipped' } },
  rdap: { parsed: { domain: domain.toUpperCase(), handle: 'D-1', objectClassName: 'domain', conformance: ['rdap_level_0'], links: [{ rel: 'self' }], events: [{ action: 'registration', date: CREATED }], lifecycle: { createdDateIso: CREATED } } },
  whois: { skipped: true }, ...more });
const cohort = (size: number) => Array.from({ length: size }, (_, index) => JSON.stringify(lookup(`cohort-${index}.dev`))).join('\n');
const page = (domain: string) => lookup(domain, { availability: { pageTitle: 'Example account centre', faviconHash: 'a'.repeat(64), pageIdentity: { identityVersion: 3, version: 1, status: 'success', observedAt: AT,
  scanMode: 'deep', source: 'html', complete: true, truncated: false, canonical: { url: `https://${domain}/private?token=discarded` },
  fingerprints: { fingerprintVersion: 1, normalizedHtml: { algorithm: 'sha256', value: 'b'.repeat(64), tokenCount: 50, truncated: false },
    visibleText: { algorithm: 'simhash64-v1', value: '0123456789abcdef', tokenCount: 40, featureCount: 30, truncated: false }, domStructure: { algorithm: 'sha256', value: 'c'.repeat(64), nodeCount: 20, parser: 'static-tag-sequence-v1', truncated: false },
    formStructure: { algorithm: 'sha256', value: 'd'.repeat(64), formCount: 1, controlCount: 2, truncated: false }, resourceHosts: { algorithm: 'set-sha256', value: 'e'.repeat(64), values: ['cdn.example'], truncated: false },
    identifiers: { algorithm: 'set-sha256', value: 'f'.repeat(64), values: [{ type: 'tag-container', value: 'GTM-FIXTURE' }], truncated: false }, complete: true, truncated: false } } } });
const mail = (domain: string, mx: readonly string[], states: Readonly<{ hasMx: boolean | null; hasNullMx: boolean | null; hasSpf: boolean | null; hasDmarc: boolean | null }>) => ({ schema: 'whoisleuth.cli.bulk.item', version: 2, generatedAt: AT, query: domain, ok: true, registrableDomain: domain, type: 'domain', inputHostname: domain, isSubdomain: false, mode: 'fast',
  availability: { ...states, mxHosts: mx, dns: { status: 'success' } }, diagnostics: {}, dnsSummary: { status: 'success', a: [], aaaa: [], ns: [], mx, hasNullMx: states.hasNullMx, hasSpf: states.hasSpf, hasDmarc: states.hasDmarc } });

const change = (address: string) => ({ schema: 'whoisleuth.domain-change.input', version: 1, domain: 'example.test', resolverSnapshots: [], acmeDependencies: [], certificate: null, hsts: null,
  authoritySnapshots: ['A', 'B'].map(name => ({ label: `Authority ${name}`, source: 'supplied record', state: 'observed', observedAt: AT, records: [{ owner: 'example.test', type: 'A', value: address }] })) });
/** One planned change, with or without the check that shows its result. */
const changePacket = (hasResult: boolean) => ({ schema: 'whoisleuth.domain-change-packet.input', version: 1, domain: 'example.test', reference: 'CHG-42', preChange: change('192.0.2.10'), postChange: change('192.0.2.20'),
  assurance: { schema: 'whoisleuth.domain-assurance.input', version: 2, kind: 'planned-change', domain: 'example.test', change: { reference: 'CHG-42', startsAt: '2026-10-31T22:00:00Z', endsAt: '2026-11-01T02:00:00Z',
    milestones: [{ id: 'dns', label: 'DNS published', expectedBy: AT, evidenceSource: 'supplied record', state: 'observed', observedAt: AT, evidenceReference: 'post:dns' }],
    rollbackCriteria: [{ id: 'rollback-dns', condition: 'DNS is unavailable', owner: 'Change lead', state: 'not_met' }],
    postChangeChecks: [{ id: 'post-dns', label: 'DNS agrees', expectedState: 'aligned', evidenceSource: 'supplied record', ...(hasResult ? { state: 'matched', evidenceReference: 'post:dns' } : { state: 'not_checked', evidenceReference: null }) }] } } });

const FILE_CONTENTS: Readonly<Record<string, unknown>> = {
  'archive.json': { schema: 'whoisleuth.web-archive-history', version: 1, domain: 'example.test', startedAt: AT, completedAt: AT, queries: [
    { kind: 'earliest', observedAt: AT, requestStarted: true, outcome: 'capture', capturedAt: '2012-03-04T05:06:07.000Z', capturedStatus: 200 },
    { kind: 'latest', observedAt: AT, requestStarted: true, outcome: 'capture', capturedAt: '2026-09-01T00:00:00.000Z', capturedStatus: null }] },
  'candidates.json': { schema: 'whoisleuth.lookalike-calibration-input', version: 1, records: [
    { id: 'candidate-1', mutationFamilies: ['homoglyph', 'tld_substitution'], disposition: 'suspicious' }, { id: 'candidate-2', mutationFamilies: ['homoglyph'], disposition: 'false_positive' },
    { id: 'candidate-3', mutationFamilies: ['tld_substitution'], disposition: 'expected' }] },
  'certificates.json': { schema: 'whoisleuth.ct-event-batch', version: 1, source: { name: 'Supplied feed', reference: null, collectedAt: AT }, events: [
    { logId: 'log:1', observedAt: AT, certificateSha256: 'a'.repeat(64), dnsNames: ['event.example.test'], issuer: null, notAfter: null, completeness: 'complete', limitations: [] }] },
  'change.json': changePacket(true),
  'unfinished-change.json': changePacket(false),
  'cohort.jsonl': cohort(5),
  'small-cohort.jsonl': cohort(2),
  'ct-results.json': { schema: 'whoisleuth.cli.ct-search', version: 1, generatedAt: AT, keyword: 'example', certCount: 4, truncated: false, matches: [
    { domain: 'example.test', hostnames: ['example.test'], firstObservedAt: '2019-06-10T12:00:00.000Z', lastObservedAt: AT, certificateCount: 4 }] },
  'dated-lookup.json': lookup('example.test'),
  'feed.txt': '# Last modified: 03 Oct 2026 07:50 UTC\r\n# Version: fixture-1\r\nexact.example\r\nsub.exact.example\r\nbrand-candidate.example',
  'feed-context.json': { schema: 'whoisleuth.candidate-watch-input', version: 1, watchlists: null, selection: { name: 'Feed review', candidates: [], brandProfileId: 'review-profile', priority: 'p3', reason: 'Review the explicit local feed selection.' } },
  'link.eml': 'From: private-local-part@sender.example\r\nContent-Type: text/html\r\n\r\n<a href="https://destination.example/private?token=excluded-value">https://sender.example</a>',
  'mail-domains.json': { schema: 'whoisleuth.cli.bulk', version: 2, generatedAt: AT, results: [
    mail('receiving.example', ['mail.example.net'], { hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true }), mail('unknown.example', [], { hasMx: null, hasNullMx: null, hasSpf: null, hasDmarc: null })] },
  'mail-hosts.json': { schema: 'whoisleuth.mail-transport.input', version: 1, domain: 'example.test', mxHosts: ['example.test'], policyContext: {} },
  'mapping.json': { schema: 'whoisleuth.external-observation-mapping', version: 1, source: { name: 'Supplied feed', reference: null, collectedAt: AT },
    profile: { id: 'supplied', version: 1, domainField: 'domain', summaryField: 'summary', observedAtField: 'observedAt', referenceField: null, completenessField: null, category: 'other', evidenceClass: 'deployment_observation', limitations: [] },
    records: [{ domain: 'mapped.example.test', summary: 'Mapped observation', observedAt: AT }] },
  'other-lookup.json': lookup('other.dev'),
  'page.json': page('example.test'),
  'page-copy.json': page('copy.example'),
  'retirement.json': { schema: 'whoisleuth.domain-assurance.input', version: 2, kind: 'retirement', domain: 'retired.example', checks: { autoRenewDisabled: true, registrarLockMaintained: true } },
  'root-anchor.json': dnssecChainExample(AT).anchor,
  'selected.txt': 'Please review https://Destination.example/private?token=excluded-value today.',
  'empty.txt': 'Nothing to review.',
};

/** Put the input of every behaviour run into an empty folder. The keys in it are new each time. */
export async function writeBehaviourInputs(repositoryRoot: string, directory: string): Promise<void> {
  const at = (name: string) => path.join(directory, name);
  const save = (name: string, value: unknown) => writeFile(at(name), typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  await writeContractInputs(repositoryRoot, directory);
  for (const [name, source] of Object.entries(FILES)) await copyFile(path.join(repositoryRoot, 'test/fixtures', source), at(name));
  for (const [name, value] of Object.entries(FILE_CONTENTS)) await save(name, value);
  await save('certificate-cache.json', writeSourceCache({ source: 'sslbl', current: null, lastAttemptAt: '2026-08-01T00:00:00.000Z' }));
  const exploited = { catalogVersion: '2026.11.01', dateReleased: '2026-11-01T08:00:00.000Z', count: 1, vulnerabilities: [{ cveID: 'CVE-2026-0001' }] };
  await save('exploited-cache.json', writeSourceCache({ source: 'kev', current: await prepareRetainedSourceData('kev', parseKevSource(JSON.stringify(exploited)), new Date('2026-11-01T09:00:00.000Z')), lastAttemptAt: '2026-11-01T09:00:00.000Z' }));
  await save('domain-manifest.json', buildDomainControlManifest({ schema: 'whoisleuth.domain-control-manifest-input', version: 1, expiresAt: '2026-12-01T00:00:00.000Z', entries: [
    { domain: 'example.test', nameservers: ['ns1.example.test'], ds: [], mx: [], caa: [], tlsIssuer: null, tlsSpkiSha256: null, registrarLock: 'required', renewalReviewAt: null, note: null }] }, AT));
  await save('kept.txt', 'keep');
  const signed = selectedDkimExample();
  await save('signed.eml', signed.message);
  await save('altered.eml', Buffer.concat([signed.message, Buffer.from('Another line.\r\n')]));
  await save('dkim-key.json', signed.key);
  const packet = await readFile(at('response-packet.json'), 'utf8'), privateKey = String(generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
  await save('signing-key.pem', privateKey);
  await save('signed-packet.json', await signEvidencePackage(packet, privateKey, AT));
  await save('altered-packet.json', packet.replace('example', 'exanple'));
}
