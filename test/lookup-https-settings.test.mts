import assert from 'node:assert/strict';
import test from 'node:test';
import { createLookupViewModel, parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { buildTlsObservation } from '../lib/tls-intelligence.mts';
import { buildHttpsSettingsView } from '../frontend/src/lib/analysis/lookup-https-settings.ts';

const DNS_AT = '2026-09-01T00:00:00.000Z';
const TLS_AT = '2026-09-01T00:05:00.000Z';

type Overrides = Readonly<{ alpn?: string[]; noDefaultAlpn?: boolean; port?: number | null; target?: string | null; owner?: string; hints?: boolean; ech?: boolean; mode?: 'alias' | 'service' }>;
const httpsRecord = (options: Overrides = {}) => ({
  type: 'HTTPS', owner: options.owner ?? 'example.test', ttl: 300, priority: options.mode === 'alias' ? 0 : 1, mode: options.mode ?? 'service',
  target: options.target === undefined ? null : options.target, targetIsOwner: options.target === undefined || options.target === null,
  serviceUnavailable: false, compatible: true, parametersIgnored: false,
  parameters: { mandatory: [], alpn: options.alpn ?? ['h3', 'h2'], noDefaultAlpn: options.noDefaultAlpn ?? false, port: options.port ?? null,
    ipv4hint: options.hints ? ['192.0.2.10'] : [], ipv6hint: [], opaque: options.ech ? [{ key: 5, name: 'ech', length: 64 }] : [],
    unknownKeys: [], unsupportedMandatoryKeys: [] },
});

/** One admitted Lookup through the real response contract, so the view reads exactly what the page reads. */
function view(records: readonly unknown[] | null, httpsStatus = 'success', tls: Readonly<{ sniHost?: string; alpn?: string | null }> | null = {}) {
  const response = {
    query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test', isSubdomain: false,
    rdap: { parsed: {} }, whois: { parsed: {}, chain: [] }, diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    availability: {
      state: 'registered', domain: 'example.test', observationHostname: 'example.test',
      dns: { source: 'dns', status: 'success', scanMode: 'deep', complete: true, observedAt: DNS_AT,
        records: { a: [], ...(records ? { https: records } : {}) }, diagnostics: { https: { status: httpsStatus } } },
      ...(tls ? { tls: buildTlsObservation({ sniHost: tls.sniHost ?? 'example.test', protocol: 'TLSv1.3', alpnProtocol: tls.alpn === undefined ? 'h2' : tls.alpn },
        { observedAt: TLS_AT, now: new Date(TLS_AT) }) } : {}),
    },
  };
  const admitted = parseLookupHttpResponse(response);
  assert.ok(admitted.ok, 'the synthetic Lookup is admitted by the response contract');
  const model = createLookupViewModel(admitted.value);
  return buildHttpsSettingsView({ dnsEvidence: model.dnsEvidence, dnsRecords: model.dnsRecords, tlsEvidence: model.tlsEvidence, observationHostname: 'example.test' });
}
const outcomes = (settings: ReturnType<typeof view>) => Object.fromEntries(settings!.alpn.map(item => [item.id, item.outcome]));

test('advertised settings sit beside what the one TCP sample negotiated, and an advertised h3 option is not tested', () => {
  const settings = view([httpsRecord({ hints: true, ech: true })])!;
  assert.deepEqual([settings.advertised.name, settings.advertised.observedAt, settings.advertised.state], ['example.test', DNS_AT, 'service']);
  assert.deepEqual(settings.advertised.services, [{ priority: 1, target: null, alpn: ['h3', 'h2'], defaultAlpn: true, port: null, addressHints: true, ech: true }]);
  assert.deepEqual([settings.sample?.sniHost, settings.sample?.port, settings.sample?.observedAt, settings.sample?.protocol, settings.sample?.alpn, settings.sample?.offered],
    ['example.test', 443, TLS_AT, 'TLSv1.3', 'h2', ['h2', 'http/1.1']]);
  // h3 cannot be negotiated over TCP; the implied http/1.1 was offered but the server chose h2.
  assert.deepEqual(outcomes(settings), { h3: 'not_tested_quic', h2: 'negotiated', 'http/1.1': 'offered_not_selected' });
  assert.deepEqual(settings.untested, { otherTarget: false, otherPort: false, addressHints: true, ech: true });
  assert.equal(settings.differentNames, false);
});

test('an h2-only TCP sample never turns an h3-only advertisement into a mismatch', () => {
  const settings = view([httpsRecord({ alpn: ['h3'], noDefaultAlpn: true })])!;
  assert.deepEqual(outcomes(settings), { h3: 'not_tested_quic' });
  assert.ok(settings.alpn.every(item => item.outcome !== 'negotiated'));
});

test('another target, port or name is labelled as an untested or different scope', () => {
  const settings = view([httpsRecord({ owner: 'www.example.test', target: 'svc.example.net', port: 8443, alpn: ['h2'] })], 'success', { sniHost: 'example.test' })!;
  assert.equal(settings.advertised.name, 'www.example.test');
  assert.deepEqual(settings.untested, { otherTarget: true, otherPort: true, addressHints: false, ech: false });
  assert.equal(settings.differentNames, true);
});

test('alias-only, absent and unavailable advertisements and a missing sample stay distinct', () => {
  assert.equal(view([httpsRecord({ mode: 'alias', target: 'cdn.example.net' })])!.advertised.state, 'alias_only');
  assert.equal(view([], 'not_found')!.advertised.state, 'none');
  assert.equal(view(null, 'error')!.advertised.state, 'unavailable');
  const unsampled = view([httpsRecord()], 'success', null)!;
  assert.equal(unsampled.sample, null);
  // Without a sample nothing is negotiated or offered; every identifier stays untested.
  assert.deepEqual(outcomes(unsampled), { h3: 'not_tested_quic', h2: 'not_tested', 'http/1.1': 'not_tested' });
  // A sample that negotiated no ALPN still offered h2 and http/1.1.
  assert.deepEqual(outcomes(view([httpsRecord({ alpn: ['h2'] })], 'success', { alpn: null })), { h2: 'offered_not_selected', 'http/1.1': 'offered_not_selected' });
});

test('untrusted identifiers are bounded and nothing is produced without HTTPS or TLS evidence', () => {
  const settings = buildHttpsSettingsView({
    dnsEvidence: { observedAt: DNS_AT, diagnostics: { https: { status: 'success' } } },
    dnsRecords: { https: [{ ...httpsRecord(), target: 'not a hostname', targetIsOwner: false,
      parameters: { ...httpsRecord().parameters, alpn: ['h2', 'has space', 'x'.repeat(40), '\u0007'] } }] },
    tlsEvidence: {}, observationHostname: 'example.test',
  })!;
  assert.deepEqual([settings.advertised.services[0]!.alpn, settings.advertised.services[0]!.target], [['h2'], null]);
  assert.equal(buildHttpsSettingsView({ dnsEvidence: {}, dnsRecords: {}, tlsEvidence: {}, observationHostname: null }), null);
});
