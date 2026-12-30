import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { REGISTRAR_REPORTING_ROUTE_CATALOGUE } from '../packages/investigation/registrar-reporting-routes.mts';
import {
  abuseRecipientKindLabel,
  resolveAbuseRecipients,
} from '../frontend/src/lib/analysis/abuse-recipient-resolver.ts';

describe('abuse recipient resolver', () => {
  test('uses evidence-limited analyst labels without changing durable route kinds', () => {
    assert.equal(abuseRecipientKindLabel('registrar'), 'Registrar contact');
    assert.equal(abuseRecipientKindLabel('registry'), 'Registry contact');
    assert.equal(abuseRecipientKindLabel('security_txt'), 'security.txt contact');
    assert.equal(abuseRecipientKindLabel('application_platform'), 'Application-platform reporting route');
    assert.equal(abuseRecipientKindLabel('observed_edge'), 'Observed edge-service reporting route');
    assert.equal(
      abuseRecipientKindLabel('network_hosting'),
      'Observed endpoint network-registration contact',
    );
  });

  test('keeps separately attributed publication routes without inferring a host contact', () => {
    const result = resolveAbuseRecipients({
      registryInsights: {
        version: 1,
        // Each route keeps its own time, whatever the stored publications say.
        publications: ['registry_rdap', 'whois', 'registrar_rdap'].map(source => ({ source, observedAt: '2026-07-01T00:00:00.000Z' })),
        abuseRouting: [
          {
            kind: 'registrar',
            channel: 'email',
            contact: 'Abuse@Example.test',
            source: 'registrar RDAP abuse entity',
            observedAt: '2026-07-30T01:02:00.000Z',
            limitations: ['Mailbox monitoring is not verified.'],
          },
          {
            kind: 'registry',
            channel: 'url',
            contact: 'https://registry.example/report#form',
            source: 'Registry RDAP abuse entity',
            observedAt: '2026-07-30T01:00:00.000Z',
          },
        ],
      },
      securityTxt: {
        securityTxtVersion: 1,
        state: 'present',
        finalUrl: 'https://target.example/.well-known/security.txt',
        expiresAt: '2026-08-01T00:00:00.000Z',
        contacts: ['mailto:security@example.test', 'https://target.example/report#details'],
      },
      networkContext: {
        contextVersion: 1,
        status: 'success',
        complete: true,
        truncated: false,
        abuseRouting: [{
          kind: 'network_hosting',
          channel: 'email',
          contact: 'Network-Abuse@example.test',
          source: 'IP RDAP abuse entity',
          rdapEndpoint: 'https://rdap.example.test/ip/192.0.2.1',
          observedAt: '2026-07-30T01:02:03.000Z',
          selectedAddress: '192.0.2.1',
          selectedFrom: 'tls_connection',
          complete: true,
          truncated: false,
          limitations: ['Network registration is not hosting attribution.'],
        }],
      },
      technologyProfile: {
        version: 1, scanMode: 'deep', durationMs: null, complete: true, truncated: false, limitations: [], diagnostics: {}, browserLibraryProfile: null,
        profileVersion: 11,
        source: 'derived',
        status: 'success',
        observedAt: '2026-07-30T01:03:00.000Z',
        findings: [
          { id: 'netlify', name: 'Retained platform', category: 'delivery platform', confidence: 'medium', roles: ['application_platform'],
            evidence: [{ source: 'passive response header', role: 'application_platform', description: 'Retained platform header' }] },
          { id: 'cloudflare', name: 'Retained edge', category: 'delivery platform', confidence: 'medium', roles: ['observed_edge'],
            evidence: [{ source: 'HTTP server header', role: 'observed_edge', description: 'Retained edge header' }] },
        ],
      },
      now: new Date('2026-09-04T00:00:00.000Z'),
    });

    assert.deepEqual(result.recipients.map((item) => item.kind), [
      'registrar',
      'registry',
      'security_txt',
      'application_platform',
      'observed_edge',
      'network_hosting',
      'security_txt',
    ]);
    assert.equal(result.recipients[0]?.contact, 'abuse@example.test');
    assert.equal(result.recipients[0]?.observedAt, '2026-07-30T01:02:00.000Z');
    assert.deepEqual(result.recipients[0]?.limitations, ['Mailbox monitoring is not verified.']);
    assert.equal(result.recipients[1]?.contact, 'https://registry.example/report');
    assert.equal(result.recipients[1]?.observedAt, '2026-07-30T01:00:00.000Z');
    assert.ok(result.recipients[1]?.limitations.length);
    assert.equal(result.recipients[2]?.actionType, 'security_contact_report');
    assert.equal(result.recipients[2]?.reviewAfter, '2026-08-01T00:00:00.000Z');
    assert.equal(result.recipients[3]?.kind, 'application_platform');
    assert.equal(result.recipients[3]?.actionType, 'network_hosting_report');
    // Catalogue recheck dates become explicit instants so a recorded route keeps its deadline.
    assert.equal(result.recipients[3]?.reviewAfter, '2027-03-04T00:00:00.000Z');
    assert.equal(result.recipients[4]?.kind, 'observed_edge');
    assert.match(result.recipients[4]?.limitations.join(' ') ?? '', /does not identify the origin host/i);
    assert.equal(result.recipients[5]?.contact, 'network-abuse@example.test');
    assert.equal(result.recipients[5]?.actionType, 'network_hosting_report');
    assert.match(result.recipients[5]?.limitations.join(' ') ?? '', /selected endpoint address: 192\.0\.2\.1/i);
    assert.match(result.recipients[5]?.limitations.join(' ') ?? '', /rdap observed at 2026-07-30/i);
    assert.equal(result.coverage.find((item) => item.kind === 'network_hosting')?.state, 'found');
  });

  test('withholds a registration route without a usable time, and a destination shared by the registry and the registrar', () => {
    const at = '2026-07-30T01:00:00.000Z';
    const entry = REGISTRAR_REPORTING_ROUTE_CATALOGUE.find(item => item.channel === 'email')!;
    const now = new Date(`${entry.reviewedAt}T12:00:00.000Z`);
    const resolve = (abuseRouting: readonly Record<string, unknown>[], catalogue: Readonly<{ registrarIanaId?: unknown; registrationObservedAt?: unknown; registryContacts?: unknown }> = {}) => {
      const { recipients, publishedRoutes } = resolveAbuseRecipients({ now, ...catalogue, registryInsights: { version: 1, abuseRouting,
        publications: ['registry_rdap', 'registrar_rdap', 'whois'].map(source => ({ source, observedAt: at })) } });
      return { recipients: recipients.map(item => [item.kind, item.contact, item.observedAt]), published: publishedRoutes.length };
    };
    const route = (kind: string, contact: string, extra: Record<string, unknown> = {}) =>
      ({ kind, channel: 'email', contact, source: 'Registry RDAP abuse entity', observedAt: at, ...extra });
    const { observedAt: _, ...undated } = route('registry', 'desk@example.test');
    assert.deepEqual(resolve([undated]), { recipients: [], published: 0 }, 'missing');
    for (const observedAt of [undefined, null, '', 'yesterday', 0]) {
      assert.deepEqual(resolve([{ ...undated, observedAt }]), { recipients: [], published: 0 }, String(observedAt));
    }
    assert.deepEqual(resolve([{ ...undated, observedAt: at }]), { recipients: [['registry', 'desk@example.test', at]], published: 1 });
    // The same address in another written form is still the same destination.
    assert.deepEqual(resolve([route('registry', 'mailto:Desk@Example.test'), route('registrar', 'desk@example.test'), route('registrar', 'other@example.test')]),
      { recipients: [['registrar', 'other@example.test', at]], published: 1 });
    const telephone = (kind: string, contact: string) => route(kind, contact, { channel: 'phone' });
    assert.deepEqual(resolve([telephone('registry', 'tel:+61-2-5550-0123'), telephone('registrar', '+61 (2) 5550.0123')]), { recipients: [], published: 0 });
    // A country code is not inferred, and each number is shown as it was published.
    assert.deepEqual(resolve([telephone('registry', '+61 2 5550 0123'), telephone('registrar', '02 5550 0123')]).recipients,
      [['registrar', '02 5550 0123', at], ['registry', '+61 2 5550 0123', at]]);
    // Catalogue guidance needs the time of the answer that named the registrar, and is not counted as a published contact.
    const registrarIanaId = entry.ianaIds[0], guidance = ['registrar', entry.contact, at];
    assert.deepEqual(resolve([], { registrarIanaId, registrationObservedAt: at }), { recipients: [guidance], published: 0 });
    for (const registrationObservedAt of [undefined, null, 'yesterday']) {
      assert.deepEqual(resolve([], { registrarIanaId, registrationObservedAt }).recipients, [], String(registrationObservedAt));
    }
    assert.deepEqual(resolve([route('registry', entry.contact)], { registrarIanaId, registrationObservedAt: at }), { recipients: [], published: 0 });
    // Nor does it restore an address that the registry lists as its own, even one that supplies no route.
    for (const contact of [entry.contact, 'mailto:' + entry.contact.toUpperCase()]) {
      assert.deepEqual(resolve([], { registrarIanaId, registrationObservedAt: at, registryContacts: [{ channel: 'email', contact }] }).recipients, [], contact);
    }
    assert.deepEqual(resolve([], { registrarIanaId, registrationObservedAt: at, registryContacts: [{ channel: 'email', contact: 'desk@example.test' }, null] }).recipients, [guidance]);
  });

  test('rejects malformed, credential-bearing, and overlong contacts', () => {
    const result = resolveAbuseRecipients({
      registryInsights: {
        version: 1,
        abuseRouting: [
          { kind: 'registrar', contact: 'not a contact', channel: 'email' },
          { kind: 'registry', contact: 'https://user:secret@registry.example/report', channel: 'url' },
          { kind: 'registry', contact: `https://registry.example/${'a'.repeat(400)}`, channel: 'url' },
          { kind: 'registrar', contact: '+61 (0) 1234 5678', channel: 'phone' },
        ].map(route => ({ ...route, observedAt: '2026-01-01T01:02:03.000Z' })),
      },
      securityTxt: {
        securityTxtVersion: 1,
        state: 'present',
        contacts: ['javascript:alert(1)', 'mailto:missing-at-sign'],
      },
    });

    assert.equal(result.recipients.length, 1);
    assert.equal(result.recipients[0]?.channel, 'phone');
    assert.equal(result.recipients[0]?.contact, '+61 (0) 1234 5678');
  });

  test('preserves unavailable and not-collected states instead of claiming no route exists', () => {
    const result = resolveAbuseRecipients({});
    assert.equal(result.recipients.length, 0);
    assert.equal(result.coverage.find((item) => item.kind === 'registrar')?.state, 'unavailable');
    assert.equal(result.coverage.find((item) => item.kind === 'registry')?.state, 'unavailable');
    assert.equal(result.coverage.find((item) => item.kind === 'security_txt')?.state, 'not_collected');
    assert.equal(result.coverage.find((item) => item.kind === 'network_hosting')?.state, 'not_collected');
  });

  test('keeps a partial network source unavailable when it has no usable route', () => {
    const result = resolveAbuseRecipients({
      networkContext: {
        contextVersion: 1,
        status: 'partial',
        complete: false,
        truncated: true,
        abuseRouting: [],
      },
    });
    const coverage = result.coverage.find((item) => item.kind === 'network_hosting');
    assert.equal(coverage?.state, 'unavailable');
    assert.match(coverage?.detail ?? '', /incomplete/i);
  });

  test('distinguishes an unrequested security.txt file from a fetched file without a usable contact', () => {
    const present = resolveAbuseRecipients({
      securityTxt: { securityTxtVersion: 1, state: 'present', contacts: ['not-a-route'] },
    });
    const absent = resolveAbuseRecipients({
      securityTxt: { securityTxtVersion: 1, state: 'absent', contacts: [] },
    });
    assert.match(present.coverage.find((item) => item.kind === 'security_txt')?.detail ?? '', /fetched.*no usable/iu);
    assert.match(absent.coverage.find((item) => item.kind === 'security_txt')?.detail ?? '', /collected with state absent/iu);
    assert.doesNotMatch(absent.coverage.find((item) => item.kind === 'security_txt')?.detail ?? '', /not requested/iu);
  });

  test('withholds stale provider routes and keeps edge evidence separate from origin hosting', () => {
    const result = resolveAbuseRecipients({
      technologyProfile: {
        version: 1, scanMode: 'deep', durationMs: null, complete: true, truncated: false, limitations: [], diagnostics: {}, browserLibraryProfile: null,
        profileVersion: 11,
        source: 'derived',
        status: 'success',
        observedAt: '2027-03-03T01:00:00.000Z',
        findings: [{ id: 'cloudflare', name: 'Retained edge', category: 'delivery platform', confidence: 'medium', roles: ['observed_edge'],
          evidence: [{ source: 'HTTP server header', role: 'observed_edge', description: 'Retained edge header' }] }],
      },
      now: new Date('2027-03-04T00:00:00.000Z'),
    });
    assert.equal(result.recipients.some((item) => item.kind === 'observed_edge'), false);
    assert.equal(result.coverage.find((item) => item.kind === 'observed_edge')?.state, 'stale');
    assert.match(result.limitations.join(' '), /neither establishes the origin host/u);
  });
});
