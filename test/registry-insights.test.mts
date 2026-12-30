import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildRegistryInsights, publishedContactRoutes } from '../lib/registry-insights.mts';
import { parseRdap } from '../lib/rdap.mts';
import { isSupportedRegistryInsightsVersion } from '../packages/contracts/registry-insights.mts';

describe('registry insight interpretation', () => {
  test('requires positive WHOIS authority before interpreting lifecycle or absent locks', () => {
    for (const registrationStatus of ['not_found', 'inconclusive', undefined, 'unexpected']) {
      const result = buildRegistryInsights({
        rdapStatus: 'error', whoisStatus: 'complete',
        whoisParsed: { registrationStatus, chainStatus: 'complete', statuses: ['pendingDelete'] },
      });
      assert.equal(result.version, 3);
      assert.equal(result.publications[1]?.state, 'complete', 'collection completion remains separate');
      assert.equal(result.lifecycle.stage, 'unknown');
      assert.equal(result.lifecycle.pendingDelete, null);
      assert.deepEqual(result.lifecycle.hold, { client: null, server: null });
      assert.deepEqual(result.lifecycle.locks, { client: null, server: null, clientStatuses: [], serverStatuses: [] });
    }
    for (const whoisStatus of ['complete', 'partial']) {
      const result = buildRegistryInsights({ whoisStatus,
        whoisParsed: { registrationStatus: 'registered', statuses: ['clientHold'] },
      });
      assert.equal(result.lifecycle.stage, 'hold');
      assert.equal(result.lifecycle.hold.client, true);
      assert.equal(result.lifecycle.hold.server, whoisStatus === 'complete' ? false : null);
    }
    const rdap = buildRegistryInsights({ rdapStatus: 'success', rdapParsed: { statuses: ['pendingTransfer'] },
      whoisStatus: 'complete', whoisParsed: { registrationStatus: 'not_found', statuses: [] },
    });
    assert.equal(rdap.lifecycle.stage, 'pending_transfer', 'negative WHOIS cannot erase positive registry evidence');
  });

  test('retains historical derivation explicitly and rejects unknown insight versions', () => {
    const input = { whoisStatus: 'complete', whoisParsed: { registrationStatus: 'not_found', statuses: [] } };
    const historical = buildRegistryInsights(input, { version: 1 });
    assert.equal(historical.version, 1);
    assert.equal(historical.lifecycle.stage, 'registered');
    assert.equal(historical.lifecycle.locks.client, false);
    assert.equal(buildRegistryInsights(input).lifecycle.stage, 'unknown');
    for (const value of [1, 2, 3]) assert.equal(isSupportedRegistryInsightsVersion(value), true);
    for (const value of [undefined, null, 0, 4, '2']) assert.equal(isSupportedRegistryInsightsVersion(value), false);
    assert.throws(() => buildRegistryInsights(input, { version: 4 as 2 }), /Unsupported registry insight version/u);
  });

  test('uses the full admitted status inventory independently of ordering, duplicates and display caps', () => {
    for (const status of [
      [...Array.from({ length: 80 }, () => 'active'), 'pending delete'],
      ['pending delete', ...Array.from({ length: 80 }, () => 'active')],
      [...Array.from({ length: 99 }, (_, index) => `status-${index}`), 'pending delete'],
    ]) {
      const parsed = parseRdap('domain', { ldhName: 'example.test', status });
      assert.ok(parsed);
      assert.equal(parsed.statuses.length, status.length);
      assert.equal(parsed.statusesTruncated, false);
      const result = buildRegistryInsights({ rdapParsed: parsed, rdapStatus: 'success' });
      assert.equal(result.lifecycle.pendingDelete, true);
      assert.equal(result.lifecycle.stage, 'pending_delete');
      assert.equal(result.publications[0]?.state, 'complete');
      assert.ok(result.lifecycle.rawStatuses.length <= 40);
      if (status.length === 100) assert.match(result.lifecycle.limitation, /40 of 100/u);
    }
    for (const parsed of [
      { statuses: [...Array.from({ length: 100 }, () => 'active'), 'pending delete'] },
      { statuses: ['active', {}] },
      parseRdap('domain', { ldhName: 'example.test', status: [...Array.from({ length: 100 }, () => 'active'), 'pending delete'] }),
    ]) {
      const result = buildRegistryInsights({ rdapParsed: parsed, rdapStatus: 'success' });
      assert.equal(result.lifecycle.pendingDelete, null);
      assert.equal(result.publications[0]?.state, 'partial');
    }
  });

  test('scopes disclosure to registrant evidence rather than unrelated redaction prose', () => {
    const entity = { roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'Published Contact']]] };
    for (const name of ['Technical Email', 'Unclassified Contact']) {
      const parsed = parseRdap('domain', {
        ldhName: 'example.test', entities: [entity],
        redacted: [{ name: { description: name }, reason: { description: 'Registrant requested privacy' }, method: 'removal',
          prePath: '$.entities[?(@.roles[0] == "technical")].vcardArray' }],
      });
      assert.ok(parsed);
      assert.equal(parsed.redactions.length, 1);
      assert.equal(parsed.registrant?.name, 'Published Contact');
      const result = buildRegistryInsights({ rdapParsed: parsed, rdapStatus: 'success' });
      assert.equal(result.contactDisclosure.registryRdap.state, 'public');
      assert.equal(result.publications[0]?.redactionCount, 1);
      const missing = buildRegistryInsights({ rdapParsed: { ...parsed, registrant: null }, rdapStatus: 'success' });
      assert.equal(missing.contactDisclosure.registryRdap.state, 'unavailable');
    }
    const scoped = parseRdap('domain', { ldhName: 'example.test', entities: [entity],
      redacted: [{ name: { description: 'Registrant Email' }, method: 'removal' }],
    });
    assert.ok(scoped);
    assert.equal(scoped.redactions.length, 1);
    assert.equal(buildRegistryInsights({ rdapParsed: scoped, rdapStatus: 'success' }).contactDisclosure.registryRdap.state, 'redacted');
    const late = buildRegistryInsights({ rdapParsed: { ...scoped, redactions: [
      ...Array.from({ length: 99 }, (_, index) => ({ name: `Technical field ${index}`, method: 'removal' })),
      ...scoped.redactions,
    ] }, rdapStatus: 'success' });
    assert.equal(late.contactDisclosure.registryRdap.state, 'redacted');
    assert.equal(late.publications[0]?.redactionCount, 100);
  });

  test('keeps privacy proxy, raw lifecycle statuses, and registry locks distinct', () => {
    const result = buildRegistryInsights({
      rdapStatus: 'success',
      rdapFetchedAt: '2026-07-28T00:00:00.000Z',
      rdapParsed: {
        statuses: ['client transfer prohibited', 'server update prohibited', 'redemption period'],
        registrant: { org: 'Example Privacy Protection Service' },
        abuse: { email: 'registry-abuse@example.test', abuseContactOf: 'publisher' },
        conformance: ['rdap_level_0'],
        redactions: [],
      },
      whoisStatus: 'complete',
      whoisParsed: {
        statuses: ['clientTransferProhibited', 'redemptionPeriod'],
        registrantOrg: 'REDACTED FOR PRIVACY',
        chainStatus: 'complete',
        fieldsTruncated: [],
      },
    });

    assert.equal(result.contactDisclosure.registryRdap.state, 'privacy_proxy');
    assert.equal(result.contactDisclosure.whois.state, 'redacted');
    assert.equal(result.lifecycle.stage, 'redemption');
    assert.equal(result.lifecycle.redemption, true);
    assert.equal(result.lifecycle.pendingDelete, false);
    assert.equal(result.lifecycle.locks.client, true);
    assert.equal(result.lifecycle.locks.server, true);
    assert.deepEqual(result.lifecycle.rawStatuses, [
      'client transfer prohibited',
      'server update prohibited',
      'redemption period',
    ]);
    assert.equal(result.publications[0]?.state, 'complete');
    assert.equal(result.abuseRouting[0]?.contact, 'registry-abuse@example.test');
    assert.equal(result.rdapCapabilities.registry.state, 'complete');
    assert.equal(result.rdapCapabilities.registry.reverseSearch.state, 'not_advertised');
    assert.equal(result.rdapCapabilities.registrar.state, 'unavailable');
  });

  test('contact routes follow the recorded holder, and an unrelated publication cannot hide a valid one', () => {
    const contact = (abuseContactOf?: string, email = 'desk@example.test') => ({ email, ...(abuseContactOf ? { abuseContactOf } : {}) });
    const answer = (...abuse: unknown[]) => ({ domain: 'example.test', entitiesByRole: { abuse }, abuse: abuse[0] });
    const whoisParsed = { domainName: 'example.test', abuseEmail: 'desk@example.test' };
    const routes = (input: Parameters<typeof buildRegistryInsights>[0], version?: 1 | 2) =>
      buildRegistryInsights(input, version ? { version } : {}).abuseRouting.map(({ kind, contact: address, source }) => [kind, address, source]);
    const registry = 'Registry RDAP abuse entity', registrar = 'Registrar RDAP abuse entity', whois = 'WHOIS registrar abuse fields';

    for (const [holder, own, referred] of [['publisher', 'registry', 'registrar'], ['registrar', 'registrar', 'registrar'],
      ['unresolved', null, null], [undefined, null, null], ['unknown', null, null]] as const) {
      const parsed = answer(contact(holder));
      assert.deepEqual(routes({ rdapParsed: parsed }), own ? [[own, 'desk@example.test', registry]] : [], String(holder));
      assert.deepEqual(routes({ registrarRdapParsed: parsed }), referred ? [[referred, 'desk@example.test', registrar]] : [], String(holder));
    }
    const several = { ...answer(contact('registrar')), registrarAmbiguous: true };
    assert.deepEqual(routes({ rdapParsed: several }), []);
    // A contact that is not a route does not hide one listed after it, and each role keeps its own.
    assert.deepEqual(routes({ rdapParsed: answer(contact('unresolved', 'holder@example.test'), contact('registrar'), contact('publisher', 'registry@example.test')) }),
      [['registry', 'registry@example.test', registry], ['registrar', 'desk@example.test', registry]]);

    // The registrar's own answer and WHOIS keep their attribution. An answer that cannot support a contact is left out first.
    const at = '2026-08-13T01:02:03.000Z', whoisAt = '2026-08-13T01:02:04.000Z', phone = '+61.212345678';
    const times = { rdap: at, registrarRdap: at, whois: { email: whoisAt, phone: whoisAt } }, none = { email: null, phone: null };
    const all = { rdapParsed: answer(contact('registrar')), registrarRdapParsed: answer(contact('publisher')), whoisParsed };
    for (const [contactTimes, source] of [[times, registrar], [{ ...times, registrarRdap: null }, whois],
      [{ ...times, registrarRdap: null, whois: none }, registry], [{ rdap: null, registrarRdap: null, whois: none }, null]] as const) {
      assert.deepEqual(routes({ ...all, contactTimes }), source ? [['registrar', 'desk@example.test', source]] : []);
    }
    // Each WHOIS contact needs its own time, and offers nothing where none was established.
    const directory = { ...whoisParsed, abusePhone: phone };
    assert.deepEqual(routes({ whoisParsed: directory }), []);
    assert.deepEqual(routes({ whoisParsed: directory, contactTimes: { ...times, whois: { email: null, phone: whoisAt } } }), [['registrar', phone, whois]]);

    // One destination for both the registry and the registrar establishes neither. Other contacts are kept.
    const listed = (email: string, telephone: string | null = null, extra: Record<string, unknown> = {}) => ({ domain: 'example.test',
      abuse: { email, phone: telephone, abuseContactOf: 'publisher' }, ...extra });
    const root = listed('Desk@Example.test', '+61 2 1234 5678');
    for (const [referral, kept] of [
      [listed('desk@example.test', phone), []],
      [listed('desk@example.test', '+61.299999999'), [['registry', '+61 2 1234 5678', registry], ['registrar', '+61.299999999', registrar]]],
      [listed('other@example.test', phone), [['registry', 'Desk@Example.test', registry], ['registrar', 'other@example.test', registrar]]],
      [listed('desk@example.test', phone, { registrar: { email: 'help@example.test' } }), [['registrar', 'help@example.test', 'Registrar RDAP registrar entity']]],
    ] as const) assert.deepEqual(routes({ rdapParsed: root, registrarRdapParsed: referral, contactTimes: times }), kept);
    // An answer that is left out contests nothing, and WHOIS contests each channel separately.
    assert.deepEqual(routes({ rdapParsed: root, registrarRdapParsed: listed('desk@example.test', phone), contactTimes: { ...times, registrarRdap: null } }),
      [['registry', 'Desk@Example.test', registry], ['registry', '+61 2 1234 5678', registry]]);
    assert.deepEqual(routes({ rdapParsed: root, whoisParsed: directory, contactTimes: { ...times, whois: { email: null, phone: whoisAt } } }),
      [['registry', 'Desk@Example.test', registry]]);

    // One answer can also list an address for more than one holder, in either order. Every listed address counts.
    const holds = (abuseContactOf: string, emails: readonly string[], phones: readonly string[] = []) =>
      ({ abuseContactOf, email: emails[0] ?? null, emails, phone: phones[0] ?? null, phones });
    const shared = 'shared@example.test', separate = 'separate@example.test', encoded = 'mailto:Shared%40example.test?subject=Report', own = ['publisher', [shared]] as const;
    type Holding = Parameters<typeof holds>;
    const listings: readonly (readonly [string, readonly Holding[], readonly (readonly [string, string])[]])[] = [
      ['a direct and a registrar contact', [[...own], ['registrar', [shared]]], []],
      ['another letter case', [[...own], ['registrar', ['Shared@Example.test']]], []],
      ['a mail link', [['publisher', ['mailto:' + shared]], ['registrar', [shared]]], []],
      ['a telephone of the direct contact', [['publisher', [shared], [phone]], ['registrar', [shared]]], [['registry', phone]]],
      ['a telephone of the registrar', [[...own], ['registrar', [shared], [phone]]], [['registrar', phone]]],
      ['a separate telephone for each', [['publisher', [shared], ['+61 1111 1111']], ['registrar', [shared], [phone]]], [['registrar', phone], ['registry', '+61 1111 1111']]],
      ['a shared telephone', [['publisher', [shared], ['+61 2 1234 5678']], ['registrar', [separate], [phone]]], [['registrar', separate], ['registry', shared]]],
      ['an encoded mail link with a subject', [['publisher', [encoded]], ['registrar', [shared]]], []],
      ['a telephone link', [['publisher', [], ['tel:+61-2-1234-5678']], ['registrar', [], [phone]]], []],
      ['other telephone separators', [['publisher', [], ['+61 (2) 1234\u20115678']], ['registrar', [], [phone]]], []],
      ['a number without its prefix', [['publisher', [], ['61 2 1234 5678']], ['registrar', [], [phone]]], [['registrar', phone], ['registry', '61 2 1234 5678']]],
      ['a national number', [['publisher', [], ['02 1234 5678']], ['registrar', [], [phone]]], [['registrar', phone], ['registry', '02 1234 5678']]],
      ['an extension', [['publisher', [], ['tel:+61-2-1234-5678;ext=9']], ['registrar', [], [phone]]], [['registrar', phone], ['registry', 'tel:+61-2-1234-5678;ext=9']]],
      ['a further mail link of the direct contact', [['publisher', [separate, encoded]], ['registrar', [shared]]], [['registry', separate]]],
      ['a further mail link of the registrar', [[...own], ['registrar', [separate, encoded]]], [['registrar', separate]]],
      ['a further address of the direct contact', [['publisher', [separate, shared]], ['registrar', [shared]]], [['registry', separate]]],
      ['a further direct contact', [[...own], ['publisher', [separate]], ['registrar', [shared]]], [['registry', separate]]],
      ['a contact of another party', [['publisher', [shared], [phone]], ['unresolved', [shared]]], [['registry', phone]]],
      ['a registrar contact of another party', [['registrar', [shared], [phone]], ['unresolved', [shared]]], [['registrar', phone]]],
      ['one holder that repeats it', [[...own], [...own]], [['registry', shared]]],
    ];
    for (const [label, held, expected] of listings) for (const order of [held, [...held].reverse()]) {
      const found = routes({ rdapParsed: answer(...order.map(item => holds(...item))), contactTimes: times });
      assert.deepEqual(found.map(([kind, contact]) => [kind, contact]).sort(), expected, label);
    }
    // The registrar's answer lists itself directly and as the registrar, which is one recipient.
    const both = answer(holds('publisher', [shared]), holds('registrar', [shared]));
    assert.deepEqual(routes({ registrarRdapParsed: both, contactTimes: times }), [['registrar', shared, registrar]]);
    // A referral does not settle an address that the registry also lists as its own. An unknown holder limits only its own answer.
    const referral = answer(holds('publisher', [shared]));
    assert.deepEqual(routes({ rdapParsed: both, registrarRdapParsed: referral, contactTimes: times }), []);
    assert.deepEqual(routes({ rdapParsed: answer(holds('publisher', [separate, shared])), registrarRdapParsed: referral, contactTimes: times }),
      [['registry', separate, registry]]);
    assert.deepEqual(routes({ rdapParsed: answer(holds('unresolved', [shared])), registrarRdapParsed: referral, contactTimes: times }),
      [['registrar', shared, registrar]]);
    assert.deepEqual(publishedContactRoutes({ rdap: both, registrarRdap: referral }, times).registryContacts.map(item => item.contact), [shared, shared]);
    assert.deepEqual(publishedContactRoutes({ rdap: both, registrarRdap: referral }, { ...times, rdap: null }).registryContacts, []);

    // The role and time are read back from the answers, so a stored route keeps the fields that it always had.
    const direct = publishedContactRoutes({ rdap: root, whois: whoisParsed }, { ...times, whois: { email: null, phone: null } }).routes;
    assert.deepEqual(direct.map(route => [route.role, route.observedAt]), [['abuse', at], ['abuse', at]]);
    assert.deepEqual(Object.keys(buildRegistryInsights({ rdapParsed: root, contactTimes: times }).abuseRouting[0]!).sort(),
      ['channel', 'contact', 'kind', 'limitations', 'source']);

    // An earlier published version is still verified with the labels that it was written with.
    for (const version of [1, 2] as const) for (const holder of [undefined, 'unresolved']) {
      assert.deepEqual(routes({ rdapParsed: answer(contact(holder)), registrarRdapParsed: answer(contact(holder)) }, version),
        [['registry', 'desk@example.test', registry], ['registrar', 'desk@example.test', registrar]]);
    }
  });

  test('qualifies pending deletion with the restoration state of the same publication', () => {
    const read = (status: string[], rdapStatus = 'success') => buildRegistryInsights({
      rdapParsed: parseRdap('domain', { ldhName: 'example.test', status }),
      rdapStatus,
    }).lifecycle;
    const common = ['pending delete', 'client hold', 'server transfer prohibited'];
    for (const status of [['pending restore'], ['pendingRestore', ...common], [...common, 'pending restore']]) {
      const pending = read(status);
      assert.equal(pending.stage, 'pending_restore');
      assert.equal(pending.source, 'registry_rdap');
      assert.equal(pending.pendingRestore, true);
      assert.ok(pending.acquisitionPath[0]?.includes('registrar'));
    }
    const reversal = read([...common, 'redemption period']);
    assert.equal(reversal.stage, 'redemption');
    assert.equal(reversal.pendingDelete, true);
    assert.equal(reversal.pendingRestore, false);
    assert.equal(reversal.hold.client, true);
    assert.equal(reversal.locks.server, true);
    assert.equal(read([...common, 'pending restore', 'redemption period']).stage, 'restore_conflict');
    const partial = read(common, 'partial');
    assert.equal(partial.stage, 'delete_unqualified');
    assert.equal(partial.pendingRestore, null);
    assert.equal(partial.redemption, null);
    const fromWhois = buildRegistryInsights({
      whoisStatus: 'complete', whoisParsed: { registrationStatus: 'registered', statuses: ['pendingDelete', 'pendingRestore'] },
    });
    assert.equal(fromWhois.lifecycle.source, 'whois');
    assert.equal(fromWhois.lifecycle.stage, 'pending_restore');
  });

  test('separates pending delete from redemption and does not promise acquisition', () => {
    const result = buildRegistryInsights({
      rdapStatus: 'success',
      rdapParsed: {
        statuses: ['pendingDelete'],
        registrant: null,
        redactions: [{ name: 'Registrant', method: 'removal', postPath: '$.entities' }],
      },
      whoisStatus: 'error',
    });

    assert.equal(result.lifecycle.stage, 'pending_delete');
    assert.equal(result.lifecycle.pendingDelete, true);
    assert.equal(result.lifecycle.redemption, false);
    assert.match(result.lifecycle.limitation, /do not guarantee deletion/iu);
    assert.equal(result.contactDisclosure.registryRdap.state, 'redacted');
    assert.equal(result.contactDisclosure.whois.state, 'unavailable');
    assert.equal(result.reconciliation.state, 'partial');
  });

  test('reports source-only publication separately from conflict', () => {
    const result = buildRegistryInsights({
      rdapStatus: 'success',
      rdapParsed: {
        domain: 'candidate.example',
        registrar: { name: 'Example Registrar' },
        statuses: ['active'],
        nameservers: ['ns1.example.test'],
        registrant: { name: 'Public Registrant' },
      },
      whoisStatus: 'complete',
      whoisParsed: {
        domainName: 'candidate.example',
        registrar: 'Example Registrar',
        statuses: ['active'],
        nameservers: [],
        registrantName: 'Public Registrant',
        chainStatus: 'complete',
        fieldsTruncated: [],
      },
    });

    assert.equal(result.reconciliation.conflictCount, 0);
    assert.equal(result.reconciliation.sourceOnlyCount, 1);
    assert.equal(result.reconciliation.state, 'source_specific');
    assert.equal(result.contactDisclosure.registryRdap.state, 'public');
    assert.equal(result.contactDisclosure.whois.state, 'public');
  });

  test('keeps truncated publication diagnostics partial', () => {
    const result = buildRegistryInsights({
      rdapStatus: 'success',
      rdapParsed: {
        statuses: [],
        registrant: null,
        serverTruncated: true,
        entitiesTruncated: true,
        statusesTruncated: false,
        conformance: ['rdap_level_0'],
      },
      whoisStatus: 'partial',
      whoisParsed: {
        statuses: [],
        chainStatus: 'partial',
        fieldsTruncated: ['registrantAddress'],
      },
      registrarRdapStatus: 'unsupported',
    });

    assert.equal(result.publications[0]?.state, 'partial');
    assert.equal(result.publications[0]?.issueCount, 2);
    assert.equal(result.publications[1]?.state, 'partial');
    assert.equal(result.publications[2]?.state, 'unavailable');
    assert.equal(result.contactDisclosure.registryRdap.state, 'unavailable');
    assert.match(result.contactDisclosure.registryRdap.detail, /partial/iu);
  });

  test('does not convert a nominal success without normalized publication data into absence', () => {
    const result = buildRegistryInsights({
      rdapStatus: 'success',
      whoisStatus: 'complete',
    });

    assert.equal(result.contactDisclosure.registryRdap.state, 'unavailable');
    assert.equal(result.contactDisclosure.whois.state, 'unavailable');
    assert.equal(result.publications[0]?.state, 'unavailable');
    assert.equal(result.publications[1]?.state, 'unavailable');
  });

  test('does not invent registration or unlocked states without qualifying evidence', () => {
    const unavailable = buildRegistryInsights({
      rdapStatus: 'error',
      rdapParsed: null,
      whoisStatus: 'skipped',
      whoisParsed: null,
    });
    assert.equal(unavailable.lifecycle.stage, 'unknown');
    assert.equal(unavailable.lifecycle.label, 'Lifecycle unavailable');
    assert.equal(unavailable.lifecycle.redemption, null);
    assert.equal(unavailable.lifecycle.pendingDelete, null);
    assert.equal(unavailable.lifecycle.hold.client, null);
    assert.equal(unavailable.lifecycle.locks.client, null);
    assert.equal(unavailable.lifecycle.locks.server, null);

    const partial = buildRegistryInsights({
      rdapStatus: 'partial',
      rdapParsed: { statuses: ['pendingTransfer'], serverTruncated: true },
      whoisStatus: 'error',
    });
    assert.equal(partial.lifecycle.stage, 'pending_transfer');
    assert.equal(partial.lifecycle.pendingTransfer, true);
    assert.equal(partial.lifecycle.pendingDelete, null);
    assert.equal(partial.lifecycle.locks.client, null);
  });
});
