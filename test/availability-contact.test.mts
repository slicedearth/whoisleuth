import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDomainAvailability } from '../lib/availability.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { recordValue } from './value-assertions.mts';

async function availability(domain: string, options: unknown): Promise<Record<string, unknown>> {
  return recordValue(await checkDomainAvailability(
    domain,
    options as Parameters<typeof checkDomainAvailability>[1],
  ));
}

test('availability keeps the compact contact shape when RDAP exposes richer arrays', async () => {
  const richContact = {
    handle: 'CONTACT-1',
    name: 'Example Contact',
    names: ['Example Contact', 'Alternate Name'],
    org: 'Example Org',
    organizations: ['Example Org', 'Alternate Org'],
    email: 'first@example.com',
    emails: ['first@example.com', 'second@example.com'],
    phone: '+61 1',
    phones: ['+61 1', '+61 2'],
    address: '1 Main St',
    addresses: ['1 Main St', '2 Branch St'],
    links: [{ href: 'https://example.com/contact' }],
    publicIds: [{ type: 'Example', identifier: '123' }],
  };
  const result = await availability('example.com', {
    fast: true,
    rdapRecord: {
      upstreamStatus: 200,
      fetchedAt: '2026-01-01T00:00:00.000Z',
      rdapServer: 'https://rdap.example/domain/example.com',
      parsed: {
        statuses: ['active'], nameservers: [], events: [],
        lifecycle: {
          createdDate: '2020-01-02T03:04:05Z',
          createdDateIso: '2020-01-02T03:04:05.000Z',
          expiryDate: '2030-01-02T03:04:05Z',
          expiryDateIso: '2030-01-02T03:04:05.000Z',
        },
        registrar: richContact, registrant: richContact, abuse: richContact,
      },
    },
  });

  for (const contact of [result.registrar, result.registrant, result.abuse]) {
    const compactContact = recordValue(contact);
    assert.deepEqual(Object.keys(compactContact).sort(), ['address', 'email', 'handle', 'name', 'org', 'phone']);
    assert.equal(Object.hasOwn(compactContact, 'emails'), false);
    assert.equal(Object.hasOwn(compactContact, 'links'), false);
  }
  assert.equal(result.createdDate, '2020-01-02T03:04:05Z');
  assert.equal(result.createdDateIso, '2020-01-02T03:04:05.000Z');
  assert.equal(result.expiryDate, '2030-01-02T03:04:05Z');
  assert.equal(result.expiryDateIso, '2030-01-02T03:04:05.000Z');
});

test('does not promote an administrative organization to registrar', async () => {
  const result = await availability('example.gt', {
    featurePolicy: networkFeaturePolicy({
      WHOISLEUTH_DISABLE_DNS_INTELLIGENCE: '1',
      WHOISLEUTH_DISABLE_WEBSITE_PROBE: '1',
      WHOISLEUTH_DISABLE_TLS_INTELLIGENCE: '1',
    }),
    rdapRecord: null,
    whoisChain: [{
      server: 'whois.iana.org',
      queriedAt: '2026-07-01T00:00:00.000Z',
      response: 'domain: GT\norganisation: Registry\nrefer: registry.example\n',
    }, {
      server: 'registry.example',
      queriedAt: '2026-07-01T00:00:01.000Z',
      response: [
        'Domain Name: EXAMPLE.GT',
        'Domain Status: Active',
        'Registrant Organization: Example Holder',
        'Admin Organization: Example Holder',
        'Creation Date: 03.04.2024',
        'Registry Expiry Date: 05.11.2030',
        'Name Server: ns1.example.net',
      ].join('\n'),
    }],
  });

  assert.equal(result.state, 'registered');
  assert.equal(result.registrar, null);
  assert.equal(recordValue(result.registrant).org, 'Example Holder');
  assert.equal(result.createdDate, '03.04.2024');
  assert.equal(result.createdDateIso, '2024-04-03T00:00:00.000Z');
  assert.equal(result.expiryDate, '05.11.2030');
  assert.equal(result.expiryDateIso, '2030-11-05T00:00:00.000Z');
});
