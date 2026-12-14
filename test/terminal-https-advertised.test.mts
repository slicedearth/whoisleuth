import assert from 'node:assert/strict';
import test from 'node:test';

import { formatTerminalLookup } from '../cli/formatters/terminal.mts';

const record = (overrides: Record<string, unknown>, parameters: Record<string, unknown> = {}) => ({
  type: 'HTTPS', owner: 'example.test', ttl: 300, priority: 1, mode: 'service', target: 'example.test', targetIsOwner: true,
  serviceUnavailable: false, compatible: true, parametersIgnored: false,
  parameters: { mandatory: [], alpn: ['h2'], noDefaultAlpn: false, opaque: [], unknownKeys: [], unsupportedMandatoryKeys: [], ...parameters },
  ...overrides,
});
const lookup = (https: unknown[], diagnostics: Record<string, unknown> = { https: { status: 'success' } }) => formatTerminalLookup({
  query: 'example.test', type: 'domain', mode: 'deep', registrableDomain: 'example.test', fetchedAt: '2026-12-01T00:00:00.000Z',
  rdap: { parsed: {} }, whois: { parsed: {} }, diagnostics: {},
  availability: { state: 'registered', domain: 'example.test', observationHostname: 'example.test',
    dns: { source: 'dns', status: 'success', complete: true, observedAt: '2026-12-01T00:00:00.000Z', records: { a: ['192.0.2.10'], https }, diagnostics } },
} as never);

test('the CLI states advertised ECH, hints and alternate endpoints as advertised only, as the console does', () => {
  const output = lookup([
    record({ target: 'svc.example.net', targetIsOwner: false }, { port: 8443, alpn: ['h3', 'h2'], ipv4hint: ['192.0.2.20'], opaque: [{ key: 5, name: 'ech', length: 20 }] }),
    record({ priority: 2 }),
  ]);
  assert.match(output, /HTTPS\s+1 svc\.example\.net · port 8443 · ALPN h3, h2 · address hints advertised, not tested · ECH configuration advertised, not tested/u);
  assert.match(output, /2 example\.test · same name · ALPN h2/u);
  assert.doesNotMatch(output, /ECH (?:negotiated|accepted|in use|enabled)/iu);
});

test('alias and unavailable advisories are named, and an incomplete answer is not read as absence', () => {
  const output = lookup([record({ priority: 0, mode: 'alias', target: '.', targetIsOwner: false, serviceUnavailable: true }, { alpn: [] })]);
  assert.match(output, /HTTPS\s+0 \. · service unavailable advisory/u);
  const partial = lookup([], { https: { status: 'error' } });
  assert.doesNotMatch(partial, /HTTPS\s+0/u);
});
