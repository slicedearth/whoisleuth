import assert from 'node:assert/strict';
import test from 'node:test';
import { createLookupViewModel, parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { buildTlsObservation } from '../lib/tls-intelligence.mts';
import { buildHttpsSettingsView } from '../frontend/src/lib/analysis/lookup-https-settings.ts';

const DNS_AT = '2026-09-01T00:00:00.000Z';
const TLS_AT = '2026-09-01T00:05:00.000Z';

type Overrides = Readonly<{ alpn?: string[]; noDefaultAlpn?: boolean; port?: number | null; target?: string | null; owner?: string; hints?: boolean; ech?: boolean; mode?: 'alias' | 'service'; unavailable?: boolean; targetIsOwner?: boolean }>;
const httpsRecord = (options: Overrides = {}) => ({
  type: 'HTTPS', owner: options.owner ?? 'example.test', ttl: 300, priority: options.mode === 'alias' ? 0 : 1, mode: options.mode ?? 'service',
  target: options.unavailable ? null : options.target === undefined ? null : options.target,
  targetIsOwner: options.targetIsOwner ?? (!options.unavailable && (options.target === undefined || options.target === null)),
  serviceUnavailable: options.unavailable === true, compatible: true, parametersIgnored: false,
  parameters: { mandatory: [], alpn: options.alpn ?? ['h3', 'h2'], noDefaultAlpn: options.noDefaultAlpn ?? false, port: options.port ?? null,
    ipv4hint: options.hints ? ['192.0.2.10'] : [], ipv6hint: [], opaque: options.ech ? [{ key: 5, name: 'ech', length: 64 }] : [],
    unknownKeys: [], unsupportedMandatoryKeys: [] },
});

/** One admitted Lookup through the real response contract, so the view reads exactly what the page reads. */
const COMPLETE = { status: 'success', truncated: false, discarded: 0 };
function view(records: readonly unknown[] | null, httpsDiagnostic: Record<string, unknown> = COMPLETE, tls: Readonly<{ sniHost?: string; alpn?: string | null }> | null = {}) {
  const response = {
    query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test', isSubdomain: false,
    rdap: { parsed: {} }, whois: { parsed: {}, chain: [] }, diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    availability: {
      state: 'registered', domain: 'example.test', observationHostname: 'example.test',
      dns: { source: 'dns', status: 'success', scanMode: 'deep', complete: true, observedAt: DNS_AT,
        records: { a: [], ...(records ? { https: records } : {}) }, diagnostics: { https: httpsDiagnostic } },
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
  assert.deepEqual(settings.advertised.services, [{ owner: 'example.test', priority: 1, targetIsOwner: true, target: null, alpn: ['h3', 'h2'], defaultAlpn: true, port: null, addressHints: true, ech: true }]);
  assert.deepEqual([settings.advertised.unavailableAdvisory, settings.advertised.answerIncomplete], [false, false]);
  assert.deepEqual([settings.sample?.sniHost, settings.sample?.port, settings.sample?.observedAt, settings.sample?.protocol, settings.sample?.alpn, settings.sample?.offered],
    ['example.test', 443, TLS_AT, 'TLSv1.3', 'h2', ['h2', 'http/1.1']]);
  // h3 cannot be negotiated over TCP; the implied http/1.1 was offered but the server chose h2.
  assert.deepEqual(outcomes(settings), { h3: 'not_tested_quic', h2: 'negotiated', 'http/1.1': 'offered_not_selected' });
  assert.deepEqual(settings.untested, { otherTarget: false, unreadableTarget: false, otherPort: false, addressHints: true, ech: true });
  assert.equal(settings.differentNames, false);
});

test('an h2-only TCP sample never turns an h3-only advertisement into a mismatch', () => {
  const settings = view([httpsRecord({ alpn: ['h3'], noDefaultAlpn: true })])!;
  assert.deepEqual(outcomes(settings), { h3: 'not_tested_quic' });
  assert.ok(settings.alpn.every(item => item.outcome !== 'negotiated'));
});

test('another target, port or name is labelled as an untested or different scope', () => {
  const settings = view([httpsRecord({ owner: 'www.example.test', target: 'svc.example.net', port: 8443, alpn: ['h2'] })], COMPLETE, { sniHost: 'example.test' })!;
  assert.equal(settings.advertised.name, 'www.example.test');
  assert.deepEqual(settings.untested, { otherTarget: true, unreadableTarget: false, otherPort: true, addressHints: false, ech: false });
  assert.equal(settings.differentNames, true);
  assert.deepEqual(outcomes(settings), { h2: 'other_endpoint', 'http/1.1': 'other_endpoint' });
});

test('an advertisement relates to the sample only when its name, effective target and port are the sample’s', () => {
  // The sample still negotiated h2 to example.test:443, but the only advertisement names alternate.example on port 8443.
  const alternate = view([httpsRecord({ target: 'alternate.example', port: 8443, alpn: ['h2'] })])!;
  assert.equal(alternate.sample?.alpn, 'h2');
  assert.deepEqual(outcomes(alternate), { h2: 'other_endpoint', 'http/1.1': 'other_endpoint' });
  for (const record of [httpsRecord({ target: 'alternate.example', alpn: ['h2'] }), httpsRecord({ port: 8443, alpn: ['h2'] }),
    httpsRecord({ owner: 'www.example.test', target: 'example.test', alpn: ['h2'] })]) {
    assert.deepEqual(outcomes(view([record])), { h2: 'other_endpoint', 'http/1.1': 'other_endpoint' }, JSON.stringify([record.owner, record.target, record.parameters.port]));
  }
  // The same name, an explicit target equal to it and port 443 are comparable; h3 stays untested.
  assert.deepEqual(outcomes(view([httpsRecord({ target: 'example.test', port: 443, alpn: ['h3', 'h2'] })])),
    { h3: 'not_tested_quic', h2: 'negotiated', 'http/1.1': 'offered_not_selected' });
  // A target that is not flagged as the record's own name and cannot be read stays unknown: never the same name,
  // never related to the sample's negotiation, whether it is null or an unreadable string admitted by the reader.
  for (const target of [null, 'not a hostname']) {
    const unknown = view([httpsRecord({ target, targetIsOwner: false, alpn: ['h2'] })])!;
    assert.deepEqual([unknown.advertised.services[0]!.targetIsOwner, unknown.advertised.services[0]!.target], [false, null], String(target));
    assert.deepEqual(outcomes(unknown), { h2: 'not_tested', 'http/1.1': 'not_tested' }, String(target));
    assert.deepEqual([unknown.untested.unreadableTarget, unknown.untested.otherTarget], [true, false], String(target));
    // Beside a comparable record, the identifier it also carries is still related through that record only.
    assert.deepEqual(outcomes(view([httpsRecord({ target, targetIsOwner: false, alpn: ['h3', 'h2'] }), httpsRecord({ alpn: ['h2'], noDefaultAlpn: true })])),
      { h3: 'not_tested_quic', h2: 'negotiated', 'http/1.1': 'not_tested' }, String(target));
  }
  // An identifier carried by a comparable record is related even when another record names another endpoint.
  assert.deepEqual(outcomes(view([httpsRecord({ alpn: ['h2'], noDefaultAlpn: true }), httpsRecord({ target: 'alternate.example', alpn: ['h3', 'h2'] })])),
    { h2: 'negotiated', h3: 'not_tested_quic', 'http/1.1': 'other_endpoint' });
});

test('a target-less alias is a separate unavailability advisory, and only a complete empty answer shows none returned', () => {
  const advisory = view([httpsRecord({ mode: 'alias', unavailable: true })])!;
  assert.deepEqual([advisory.advertised.state, advisory.advertised.unavailableAdvisory, advisory.advertised.services, advisory.alpn],
    ['advisory_only', true, [], []]);
  assert.equal(view([httpsRecord({ mode: 'alias', target: 'cdn.example.net' })])!.advertised.unavailableAdvisory, false);
  assert.equal(view([], { status: 'not_found', truncated: false, discarded: 0 })!.advertised.state, 'none');
  for (const diagnostic of [{ status: 'not_found' }, { status: 'not_found', truncated: true, discarded: 0 }, { status: 'success', truncated: false, discarded: 1 }, { status: 'error', truncated: false, discarded: 0 }]) {
    assert.equal(view([], diagnostic)!.advertised.state, 'unavailable', JSON.stringify(diagnostic));
  }
  const clipped = view([httpsRecord()], { status: 'success', truncated: true, discarded: 0 })!;
  assert.deepEqual([clipped.advertised.state, clipped.advertised.answerIncomplete], ['service', true]);
  const denied = view([httpsRecord()], { status: 'not_found', truncated: false, discarded: 0 })!;
  assert.deepEqual([denied.advertised.state, denied.advertised.answerIncomplete], ['service', true]);
});

test('alias-only, absent and unavailable advertisements and a missing sample stay distinct', () => {
  assert.equal(view([httpsRecord({ mode: 'alias', target: 'cdn.example.net' })])!.advertised.state, 'alias_only');
  assert.equal(view([], { status: 'not_found', truncated: false, discarded: 0 })!.advertised.state, 'none');
  assert.equal(view(null, { status: 'error' })!.advertised.state, 'unavailable');
  const unsampled = view([httpsRecord()], COMPLETE, null)!;
  assert.equal(unsampled.sample, null);
  // Without a sample nothing is negotiated or offered; every identifier stays untested.
  assert.deepEqual(outcomes(unsampled), { h3: 'not_tested_quic', h2: 'not_tested', 'http/1.1': 'not_tested' });
  // A sample that negotiated no ALPN still offered h2 and http/1.1.
  assert.deepEqual(outcomes(view([httpsRecord({ alpn: ['h2'] })], COMPLETE, { alpn: null })), { h2: 'offered_not_selected', 'http/1.1': 'offered_not_selected' });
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
