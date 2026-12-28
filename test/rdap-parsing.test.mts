import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { parseRdap } from '../lib/rdap.mts';
import type { NormalizedRdapRecordFor } from '../lib/rdap.mts';
import { requiredValue } from './value-assertions.mts';

// More blank placeholders than the eight-value retention limit, before one real value.
const MAX_BLANK_PLACEHOLDERS = 8;

function parseFixture<const T extends string>(
  type: T,
  data: unknown,
): NormalizedRdapRecordFor<T> {
  const parsed = parseRdap(type, data);
  assert.ok(parsed);
  return parsed;
}

function arrayValue<T>(values: readonly T[], index: number): T {
  return requiredValue(values[index]);
}

describe('structured RDAP metadata', () => {
  test('preserves registrar IDs, addresses, glue, DNSSEC, and protocol notes', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'XN--BCHER-KVA.EXAMPLE',
      unicodeName: 'bücher.example',
      port43: 'whois.example',
      entities: [{
        handle: 'REG-1',
        roles: ['registrar'],
        publicIds: [{ type: 'IANA Registrar ID', identifier: '9999' }],
        vcardArray: ['vcard', [
          ['version', {}, 'text', '4.0'],
          ['fn', {}, 'text', 'Example Registrar'],
          ['adr', {}, 'text', ['', '', '1 Registry Way', 'Melbourne', 'VIC', '3000', 'AU']],
        ]],
      }],
      nameservers: [{
        ldhName: 'NS1.EXAMPLE',
        ipAddresses: {
          v4: ['192.0.2.10', 'not-an-address', '2001:db8::20'],
          v6: ['2001:db8::10', '192.0.2.20'],
        },
      }],
      secureDNS: {
        zoneSigned: true,
        delegationSigned: true,
        dsData: [
          { keyTag: 12345, algorithm: 13, digestType: 2, digest: 'ABCDEF' },
          { keyTag: 12346, algorithm: 13, digestType: 2, digest: 'not-hex' },
          { keyTag: 12347, algorithm: 13, digestType: 2 },
        ],
      },
      notices: [{ title: 'Terms', description: ['Use subject to registry terms.'] }],
      remarks: [{ title: 'Status', description: ['Data redacted by policy.'] }],
    });

    assert.equal(parsed.unicodeDomain, 'bücher.example');
    assert.equal(parsed.port43, 'whois.example');
    assert.equal(parsed.registrarIanaId, '9999');
    assert.equal(requiredValue(parsed.registrar).address, '1 Registry Way, Melbourne, VIC, 3000, AU');
    assert.deepEqual(arrayValue(parsed.nameserverDetails, 0).addresses, ['192.0.2.10', '2001:db8::10']);
    assert.equal(parsed.dsData.length, 1);
    assert.deepEqual(arrayValue(parsed.dsData, 0), { keyTag: 12345, algorithm: 13, digestType: 2, digest: 'ABCDEF' });
    assert.equal(arrayValue(parsed.notices, 0).title, 'Terms');
    assert.equal(arrayValue(arrayValue(parsed.remarks, 0).descriptions, 0), 'Data redacted by policy.');
  });

  test('bounds notice text copied into the structured response', () => {
    const parsed = parseFixture('asn', {
      startAutnum: 64496,
      endAutnum: 64496,
      parentHandle: 'PARENT-AS-BLOCK',
      port43: 'whois.rir.example',
      notices: Array.from({ length: 20 }, (_, i) => ({
        title: `Notice ${i}`,
        description: ['x'.repeat(2000)],
      })),
    });

    assert.equal(parsed.notices.length, 12);
    assert.equal(arrayValue(arrayValue(parsed.notices, 0).descriptions, 0).length, 800);
    assert.equal(parsed.noticesTruncated, true);
    assert.equal(parsed.parentHandle, 'PARENT-AS-BLOCK');
    assert.equal(parsed.port43, 'whois.rir.example');
  });

  test('discloses caps for common metadata and domain DNS inventories', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      rdapConformance: Array.from({ length: 51 }, (_, index) => `extension_${index}`),
      links: Array.from({ length: 21 }, (_, index) => ({
        rel: 'related', href: `https://rdap.example/record/${index}`,
      })),
      notices: Array.from({ length: 13 }, (_, index) => ({ title: `Notice ${index}`, description: ['Terms'] })),
      remarks: [{ title: 'x'.repeat(161), description: ['y'.repeat(801)] }],
      nameservers: Array.from({ length: 201 }, (_, index) => ({
        ldhName: `NS${index}.EXAMPLE.COM`,
        ipAddresses: index === 0
          ? { v4: Array.from({ length: 21 }, (__, address) => `192.0.2.${address}`) }
          : {},
      })),
      secureDNS: {
        dsData: Array.from({ length: 51 }, (_, index) => ({
          keyTag: index, algorithm: 13, digestType: 2,
          digest: `AB${index.toString(16).padStart(2, '0')}`,
        })),
      },
    });

    assert.equal(parsed.conformance.length, 50);
    assert.equal(parsed.conformanceTruncated, true);
    assert.equal(parsed.links.length, 20);
    assert.equal(parsed.linksTruncated, true);
    assert.equal(parsed.notices.length, 12);
    assert.equal(parsed.noticesTruncated, true);
    assert.equal(arrayValue(parsed.remarks, 0).title.length, 160);
    assert.equal(arrayValue(arrayValue(parsed.remarks, 0).descriptions, 0).length, 800);
    assert.equal(parsed.remarksTruncated, true);
    assert.equal(parsed.nameservers.length, 200);
    assert.equal(parsed.nameserversTruncated, true);
    assert.equal(arrayValue(parsed.nameserverDetails, 0).addresses.length, 20);
    assert.equal(parsed.nameserverAddressesTruncated, true);
    assert.equal(parsed.dsData.length, 50);
    assert.equal(parsed.dsDataTruncated, true);
  });

  test('bounds nameserver address candidates before normalization', () => {
    const candidates = Array.from({ length: 201 }, () => 'not-an-address');
    Object.defineProperty(candidates, 200, {
      get() {
        throw new Error('Address candidates beyond the processing cap must not be read.');
      },
    });
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      nameservers: [{
        ldhName: 'NS1.EXAMPLE.COM',
        ipAddresses: { v4: candidates },
      }],
    });
    assert.deepEqual(arrayValue(parsed.nameserverDetails, 0).addresses, []);
    assert.equal(parsed.nameserverAddressesTruncated, true);
  });

  test('marks every discarded nested RDAP family partial while retaining valid neighbours', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      status: ['active', null],
      events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }, null],
      nameservers: [{
        ldhName: 'NS1.EXAMPLE.COM',
        ipAddresses: { v4: ['192.0.2.1', 'invalid-address'] },
      }, null],
      secureDNS: {
        dsData: [{ keyTag: 12345, algorithm: 13, digestType: 2, digest: 'ABCDEF' }, null],
      },
      entities: [{ handle: 'REG-1', roles: ['registrar'] }, null],
    });

    assert.deepEqual(parsed.statuses, ['active']);
    assert.equal(parsed.events.length, 1);
    assert.deepEqual(parsed.nameservers, ['NS1.EXAMPLE.COM']);
    assert.deepEqual(arrayValue(parsed.nameserverDetails, 0).addresses, ['192.0.2.1']);
    assert.equal(parsed.dsData.length, 1);
    assert.equal(requiredValue(parsed.entitiesByRole.registrar).length, 1);
    assert.equal(parsed.statusesTruncated, true);
    assert.equal(parsed.eventsTruncated, true);
    assert.equal(parsed.nameserversTruncated, true);
    assert.equal(parsed.nameserverAddressesTruncated, true);
    assert.equal(parsed.dsDataTruncated, true);
    assert.equal(parsed.entitiesTruncated, true);
  });

  test('treats an empty required vCard name as unpublished rather than truncated', () => {
    // Registry role contacts commonly satisfy the required vCard fn property
    // with an empty value while publishing a telephone and email route.
    const abuse = {
      objectClassName: 'entity',
      roles: ['abuse'],
      vcardArray: ['vcard', [
        ['version', {}, 'text', '4.0'],
        ['fn', {}, 'text', ''],
        ['tel', { type: 'voice' }, 'uri', 'tel:+1.5555550100'],
        ['email', {}, 'text', 'abuse@registrar.example'],
      ]],
    };
    const parsed = parseFixture('domain', {
      objectClassName: 'domain',
      ldhName: 'EXAMPLE.TEST',
      entities: [{
        objectClassName: 'entity', handle: '9999', roles: ['registrar'],
        publicIds: [{ type: 'IANA Registrar ID', identifier: '9999' }],
        vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Example Registrar']]],
        entities: [abuse],
      }],
    });
    assert.equal(parsed.entitiesTruncated, false);
    const route = requiredValue(requiredValue(parsed.entitiesByRole.abuse)[0]);
    assert.equal(route.name, null);
    assert.equal(route.email, 'abuse@registrar.example');
    assert.equal(route.truncated, false);

    // A supplied value that cannot be retained still marks the entity partial.
    const rejected = {
      ...abuse,
      vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'x'.repeat(301)]]],
    };
    const partial = parseFixture('domain', { objectClassName: 'domain', ldhName: 'EXAMPLE.TEST', entities: [rejected] });
    assert.equal(partial.entitiesTruncated, true);
  });

  test('contact retention and completeness agree for blank placeholders and overlong blanks', () => {
    const withVcard = (entries: unknown[]) => parseFixture('domain', {
      objectClassName: 'domain', ldhName: 'EXAMPLE.TEST',
      entities: [{ objectClassName: 'entity', handle: 'ABUSE-1', roles: ['abuse'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ...entries]] }],
    });
    // Blank placeholders do not consume the retention budget: a later email is kept and the contact stays complete.
    const placeholders = withVcard([['fn', {}, 'text', ''], ['email', {}, 'text', [...Array(MAX_BLANK_PLACEHOLDERS).fill(''), 'abuse@registrar.example']]]);
    const placeholderRoute = requiredValue(requiredValue(placeholders.entitiesByRole.abuse)[0]);
    assert.deepEqual(placeholderRoute.emails, ['abuse@registrar.example']);
    assert.equal(placeholders.entitiesTruncated, false);
    // An overlong whitespace-only value is supplied input that cannot be retained, so the contact is partial.
    const overlong = withVcard([['fn', {}, 'text', ' '.repeat(301)], ['email', {}, 'text', 'abuse@registrar.example']]);
    assert.equal(overlong.entitiesTruncated, true);
    // A value beyond the per-property walk is dropped and reported, never silently.
    const beyondWalk = withVcard([['fn', {}, 'text', ''], ['email', {}, 'text', [...Array(40).fill(''), 'late@registrar.example']]]);
    const beyondRoute = requiredValue(requiredValue(beyondWalk.entitiesByRole.abuse)[0]);
    assert.equal(beyondRoute.emails.includes('late@registrar.example'), false);
    assert.equal(beyondWalk.entitiesTruncated, true);
    // More distinct supplied values than the retention limit are reported as partial.
    const many = withVcard([['fn', {}, 'text', ''], ['email', {}, 'text', Array.from({ length: 9 }, (_, index) => `route${index}@registrar.example`)]]);
    assert.equal(requiredValue(requiredValue(many.entitiesByRole.abuse)[0]).emails.length, 8);
    assert.equal(many.entitiesTruncated, true);
  });

  test('marks rejected children inside usable entities, notices, and remarks as partial', () => {
    const entityCases: Array<[string, Record<string, unknown>]> = [
      ['role', { roles: ['registrar', null] }],
      ['vCard', { roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Registrar'], null]] }],
      ['public ID', { roles: ['registrar'], publicIds: [{ type: 'Registry ID', identifier: '123' }, null] }],
      ['entity link', { roles: ['registrar'], links: [{ href: 'https://entity.example/contact' }, null] }],
    ];
    for (const [label, fields] of entityCases) {
      const parsed = parseFixture('domain', {
        ldhName: 'EXAMPLE.COM',
        entities: [{ handle: 'REG-1', ...fields }],
      });
      assert.equal(parsed.entitiesTruncated, true, label);
    }

    const malformedNotice = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      notices: [{ title: 'Terms', description: ['Retained neighbour.'] }, null],
    });
    assert.equal(malformedNotice.notices.length, 1);
    assert.equal(malformedNotice.noticesTruncated, true);

    const malformedRemark = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      remarks: [{ title: 'Status', description: ['Retained neighbour.'] }, { description: [null] }],
    });
    assert.equal(malformedRemark.remarks.length, 1);
    assert.equal(malformedRemark.remarksTruncated, true);

    const complete = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      entities: [{
        handle: 'REG-1',
        roles: ['registrar'],
        vcardArray: ['vcard', [['fn', {}, 'text', 'Registrar']]],
        publicIds: [{ type: 'Registry ID', identifier: '123' }],
        links: [{ href: 'https://entity.example/contact' }],
      }],
      notices: [{ description: ['Complete notice.'] }],
      remarks: [{ description: ['Complete remark.'] }],
    });
    assert.equal(complete.entitiesTruncated, false);
    assert.equal(complete.noticesTruncated, false);
    assert.equal(complete.remarksTruncated, false);
  });

  test('treats present non-array nested RDAP families as partial but leaves absent families complete', () => {
    const malformed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      status: {},
      events: {},
      nameservers: {},
      secureDNS: { dsData: {} },
      entities: {},
    });
    assert.equal(malformed.statusesTruncated, true);
    assert.equal(malformed.eventsTruncated, true);
    assert.equal(malformed.nameserversTruncated, true);
    assert.equal(malformed.dsDataTruncated, true);
    assert.equal(malformed.entitiesTruncated, true);

    const absent = parseFixture('domain', { ldhName: 'EXAMPLE.COM' });
    assert.equal(absent.statusesTruncated, false);
    assert.equal(absent.eventsTruncated, false);
    assert.equal(absent.nameserversTruncated, false);
    assert.equal(absent.nameserverAddressesTruncated, false);
    assert.equal(absent.dsDataTruncated, false);
    assert.equal(absent.entitiesTruncated, false);
  });

  test('normalizes and deterministically summarizes shuffled lifecycle events', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      events: [
        { eventAction: ' Expiration ', eventDate: '2027-01-01T00:00:00Z' },
        { eventAction: 'registration', eventDate: '2020-06-01T00:00:00Z' },
        { eventAction: 'REGISTRATION', eventDate: '2020-01-01T00:00:00Z', eventActor: 'Registry' },
        { eventAction: 'expiration', eventDate: '2028-01-01T00:00:00Z' },
        { eventAction: 'last   changed', eventDate: '2025-01-01T00:00:00Z' },
        { eventAction: 'last changed', eventDate: 'not-a-date' },
        { eventAction: 'transfer', eventDate: '2024-02-03T00:00:00Z' },
      ],
    });

    assert.equal(arrayValue(parsed.events, 2).action, 'registration');
    assert.equal(arrayValue(parsed.events, 2).actor, 'Registry');
    assert.deepEqual(parsed.lifecycle, {
      createdDate: '2020-01-01T00:00:00Z',
      reregistrationDate: null,
      expiryDate: '2028-01-01T00:00:00Z',
      updatedDate: '2025-01-01T00:00:00Z',
      transferDate: '2024-02-03T00:00:00Z',
      deletionDate: null,
      reinstantiationDate: null,
      databaseUpdatedDate: null,
      createdDateIso: '2020-01-01T00:00:00.000Z',
      reregistrationDateIso: null,
      expiryDateIso: '2028-01-01T00:00:00.000Z',
      updatedDateIso: '2025-01-01T00:00:00.000Z',
      transferDateIso: '2024-02-03T00:00:00.000Z',
      deletionDateIso: null,
      reinstantiationDateIso: null,
      databaseUpdatedDateIso: null,
    });
  });

  test('surfaces the latest valid RDAP database-update event', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      events: [
        { eventAction: 'last update of RDAP database', eventDate: '2025-01-01T00:00:00Z' },
        { eventAction: ' LAST   UPDATE OF RDAP DATABASE ', eventDate: '2026-02-03T04:05:06Z' },
        { eventAction: 'last update of RDAP database', eventDate: 'not-a-date' },
      ],
    });

    assert.equal(parsed.lifecycle.databaseUpdatedDate, '2026-02-03T04:05:06Z');
    assert.equal(parsed.lifecycle.databaseUpdatedDateIso, '2026-02-03T04:05:06.000Z');
  });

  test('selects lifecycle events identically across host timezones', () => {
    const moduleUrl = new URL('../lib/rdap.mts', import.meta.url).href;
    const fixture = {
      ldhName: 'EXAMPLE.TEST',
      events: [
        { eventAction: 'last changed', eventDate: '2026-08-15T12:00:00' },
        { eventAction: 'last changed', eventDate: '2026-08-15T03:00:00Z' },
      ],
    };
    const source = `import { parseRdap } from ${JSON.stringify(moduleUrl)}; process.stdout.write(JSON.stringify(parseRdap('domain', ${JSON.stringify(fixture)})?.lifecycle));`;
    const run = (timezone: string) => execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      encoding: 'utf8',
      env: { ...process.env, TZ: timezone },
    });
    const utc = run('UTC');
    assert.equal(run('Australia/Melbourne'), utc);
    assert.equal(JSON.parse(utc).updatedDateIso, '2026-08-15T12:00:00.000Z');
  });

  test('does not fabricate an ISO lifecycle companion for an invalid event date', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      events: [{ eventAction: 'last changed', eventDate: 'not-a-date' }],
    });
    assert.equal(arrayValue(parsed.events, 0).date, 'not-a-date');
    assert.equal(parsed.lifecycle.updatedDate, null);
    assert.equal(parsed.lifecycle.updatedDateIso, null);
  });

  test('distinguishes server-declared truncation from local display caps', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      notices: [
        {
          title: 'Search policy',
          type: ' RESULT SET TRUNCATED DUE TO AUTHORIZATION ',
          description: ['Some results were omitted.'],
        },
        {
          title: 'Ordinary notice',
          type: 'terms of service',
          description: ['The word truncated in prose is not a typed partial-state declaration.'],
        },
      ],
      remarks: [
        {
          title: 'Object policy',
          type: 'object truncated due to excessive load',
          description: ['Some object data was omitted.'],
        },
        {
          title: 'Duplicate policy',
          type: 'result set truncated due to authorization',
          description: ['Duplicate reason.'],
        },
        {
          title: 'Corrected registered value',
          type: 'object truncated due to unexplainable reason',
          description: ['RFC 9083 erratum 7986 uses the singular form.'],
        },
      ],
    });

    assert.equal(parsed.serverTruncated, true);
    assert.deepEqual(parsed.serverTruncationReasons, [
      'object truncated due to excessive load',
      'object truncated due to unexplainable reason',
      'result set truncated due to authorization',
    ]);
    assert.equal(arrayValue(parsed.notices, 0).type, 'result set truncated due to authorization');
    assert.equal(parsed.noticesTruncated, false);
    assert.equal(parsed.remarksTruncated, false);
  });

  test('does not infer server truncation from untyped prose or local caps', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      notices: Array.from({ length: 13 }, (_, index) => ({
        title: `Notice ${index}`,
        type: index === 0 ? 'unregistered truncated wording' : undefined,
        description: ['This local summary will be capped.'],
      })),
      remarks: [{
        title: 'Truncated response',
        type: 'result set truncated due to unexplainable reason',
        description: ['No registered notice or remark type was published.'],
      }],
    });

    assert.equal(parsed.noticesTruncated, true);
    assert.equal(parsed.serverTruncated, false);
    assert.deepEqual(parsed.serverTruncationReasons, []);
  });

  test('bounds malformed event data without losing valid neighbours', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      events: [
        null,
        { eventAction: 'registration\nforged', eventDate: '2020-01-01' },
        { eventAction: 'expiration', eventDate: 'x'.repeat(65) },
        { eventAction: 'last changed', eventDate: '2025-01-01', eventActor: 'x'.repeat(161) },
      ],
    });
    assert.equal(parsed.events.length, 3);
    assert.deepEqual(parsed.events[0], { action: null, date: '2020-01-01', actor: null });
    assert.deepEqual(parsed.events[1], { action: 'expiration', date: null, actor: null });
    assert.deepEqual(parsed.events[2], { action: 'last changed', date: '2025-01-01', actor: null });
    assert.equal(parsed.lifecycle.updatedDate, '2025-01-01');
    assert.equal(parsed.eventsTruncated, true);
  });

  test('qualifies rejected event subfields independently of whole-event loss', () => {
    const valid = { eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' };
    assert.equal(parseFixture('domain', { ldhName: 'example.test', events: [valid] }).eventsTruncated, false);
    for (const override of [
      { eventAction: {} }, { eventAction: 'registration\nforged' },
      { eventDate: {} }, { eventDate: 'x'.repeat(65) },
      { eventActor: 'x'.repeat(161) }, { eventActor: null },
    ]) {
      const parsed = parseFixture('domain', { ldhName: 'example.test', events: [{ ...valid, ...override }] });
      assert.equal(parsed.events.length, 1);
      assert.equal(parsed.eventsTruncated, true);
    }
  });

  test('retains multiple nested contacts per recognized role and preserves primary compatibility fields', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      entities: [{
        handle: 'REGISTRY-PARENT',
        roles: ['registrar'],
        vcardArray: ['vcard', [
          ['fn', {}, 'text', 'Primary Registrar'],
          ['email', {}, 'text', 'FIRST@EXAMPLE.COM'],
          ['email', {}, 'text', 'second@example.com'],
          ['tel', {}, 'text', '+61 1'],
          ['tel', {}, 'text', '+61 2'],
          ['adr', {}, 'text', ['', '', '1 Main St', 'Melbourne', 'VIC', '3000', 'AU']],
          ['adr', {}, 'text', ['', '', '2 Branch St', 'Sydney', 'NSW', '2000', 'AU']],
        ]],
        entities: [
          { handle: 'ABUSE-1', roles: ['abuse'], vcardArray: ['vcard', [['email', {}, 'text', 'abuse@example.com']]] },
          { handle: 'ABUSE-2', roles: ['abuse'], vcardArray: ['vcard', [['email', {}, 'text', 'security@example.com']]] },
        ],
      }],
    });

    const registrar = requiredValue(parsed.registrar);
    assert.equal(registrar.name, 'Primary Registrar');
    assert.equal(registrar.email, 'first@example.com');
    assert.deepEqual(registrar.emails, ['first@example.com', 'second@example.com']);
    assert.deepEqual(registrar.phones, ['+61 1', '+61 2']);
    assert.equal(registrar.address, '1 Main St, Melbourne, VIC, 3000, AU');
    assert.equal(registrar.addresses.length, 2);
    assert.deepEqual(
      requiredValue(parsed.entitiesByRole.abuse).map((entity: { handle: unknown }) => entity.handle),
      ['ABUSE-1', 'ABUSE-2'],
    );
    assert.equal(requiredValue(parsed.abuse).handle, 'ABUSE-1');
  });

  test('an abuse contact records whose contact it is only where the answer establishes it', () => {
    const entity = (roles: unknown, email: string | null, entities: unknown[] = [], phone?: string) => ({
      objectClassName: 'entity', roles, entities,
      ...(email || phone ? { vcardArray: ['vcard', [
        ...(email ? [['email', {}, 'text', email]] : []), ...(phone ? [['tel', {}, 'text', phone]] : []),
      ]] } : {}),
    });
    const desk = (roles: unknown = ['abuse'], email = 'desk@example.test', phone?: string) => entity(roles, email, [], phone);
    const party = (roles: unknown, entities: unknown[] = [], handle = 'PARTY-1') => ({ ...entity(roles, null, entities), handle });
    const holders = (entities: unknown) => {
      const parsed = parseFixture('domain', { ldhName: 'example.test', entities });
      assert.deepEqual(parsed.abuse, parsed.entitiesByRole.abuse?.[0] ?? null);
      return parsed.entitiesByRole.abuse?.map(contact => [contact.email, contact.abuseContactOf]);
    };
    const nested = [party(['registrar'], [desk()])];
    const cases: readonly (readonly [string, unknown[], readonly string[]])[] = [
      ['listed directly on the domain', [desk()], ['publisher']],
      ['listed directly with another function', [desk(['abuse', 'technical'])], ['publisher']],
      ['under the only registrar', nested, ['registrar']],
      ['the registrar itself', [desk(['registrar', 'abuse'])], ['registrar']],
      ['under a registrant', [party(['registrant'], [desk()])], ['unresolved']],
      ['the registrant itself', [desk(['registrant', 'abuse'])], ['unresolved']],
      ['under a reseller of the registrar', [party(['registrar'], [party(['reseller'], [desk()])])], ['unresolved']],
      ['under a contact that names no party', [party(['registrar'], [party(['technical'], [desk()])])], ['unresolved']],
      ['under a registrar that is also the registrant', [party(['registrar', 'registrant'], [desk()])], ['unresolved']],
      ['under a registrar without any identity', [entity(['registrar'], null, [desk()])], ['unresolved']],
      ['under one of two registrars', [...nested, party(['registrar'], [], 'PARTY-2')], ['unresolved']],
      ['beside a registrar without any identity', [...nested, entity(['registrar'], null)], ['unresolved']],
      ['beside a nested registrar', [...nested, party(['registrant'], [party(['registrar'], [], 'PARTY-2')], 'PARTY-3')], ['unresolved']],
      ['under a parent with malformed roles', [party('registrar', [desk()])], ['unresolved']],
      ['beside entities that were not read', [desk(['registrar', 'abuse']), ...Array.from({ length: 100 }, () => party(['technical']))], ['unresolved']],
      // The holder does not depend on the address. A shared one is withheld when the routes are chosen.
      ['the same address listed directly', [...nested, desk(['abuse'], 'DESK@example.test')], ['registrar', 'publisher']],
      ['the same telephone listed for a registrant', [party(['registrar'], [desk(['abuse'], 'one@example.test', '+61 1')]),
        party(['registrant'], [desk(['abuse'], 'two@example.test', '+61 1')])], ['registrar', 'unresolved']],
      ['separate direct and registrar contacts', [desk(['abuse'], 'registry@example.test'), ...nested], ['publisher', 'registrar']],
    ];
    for (const [label, entities, expected] of cases) assert.deepEqual(holders(entities)?.map(([, holder]) => holder), expected, label);
    // The published values stay readable, and only a domain's abuse contacts are marked.
    assert.deepEqual(holders([party(['registrant'], [desk()])]), [['desk@example.test', 'unresolved']]);
    assert.doesNotMatch(JSON.stringify(parseFixture('domain', { ldhName: 'example.test', entities: [desk(['technical'])] })), /abuseContactOf/u);
    for (const type of ['ipv4', 'asn'] as const) assert.doesNotMatch(JSON.stringify(parseFixture(type, { entities: nested })), /abuseContactOf/u);
  });

  test('bounds contacts per role, repeated vCard values, public IDs, and links', () => {
    const entities = Array.from({ length: 8 }, (_, index) => ({
      handle: `CONTACT-${index}`,
      roles: ['technical'],
      publicIds: Array.from({ length: 25 }, (__, id) => ({ type: `Type ${id}`, identifier: `ID-${id}` })),
      links: Array.from({ length: 15 }, (__, link) => ({ href: `https://example.com/${link}`, rel: 'related' })),
      vcardArray: ['vcard', Array.from({ length: 12 }, (__, email) => ['email', {}, 'text', `user${email}@example.com`])],
    }));
    const parsed = parseFixture('domain', { ldhName: 'EXAMPLE.COM', entities });

    const technical = requiredValue(parsed.technical);
    assert.equal(requiredValue(parsed.entitiesByRole.technical).length, 5);
    assert.equal(technical.emails.length, 8);
    assert.equal(technical.publicIds.length, 20);
    assert.equal(technical.links.length, 10);
    assert.equal(technical.truncated, true);
    assert.equal(parsed.entitiesTruncated, true);
    assert.deepEqual(parsed.truncatedEntityRoles, ['technical']);
  });

  test('rejects malformed contact values and unsafe links without discarding valid neighbours', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      links: [
        { href: 'javascript:alert(1)', rel: 'self' },
        { href: 'https://rdap.example/domain/example.com', rel: 'self', title: 'Record' },
      ],
      entities: [{
        handle: 'CONTACT\nFORGED',
        roles: ['registrant', 'unrecognized-role'],
        vcardArray: ['vcard', [
          ['fn', {}, 'text', 'Valid Name'],
          ['email', {}, 'text', 'bad\n@example.com'],
          ['email', {}, 'text', 'valid@example.com'],
          ['tel', {}, 'text', { unexpected: true }],
        ]],
        links: [{ href: 'data:text/plain,secret' }, { href: 'http://example.com/contact' }],
      }],
    });

    assert.equal(parsed.links.length, 1);
    const registrant = requiredValue(parsed.registrant);
    assert.equal(arrayValue(parsed.links, 0).href, 'https://rdap.example/domain/example.com');
    assert.equal(registrant.handle, null);
    assert.deepEqual(registrant.emails, ['valid@example.com']);
    assert.equal(registrant.links.length, 1);
    assert.equal(registrant.truncated, true);
    assert.equal(parsed.linksTruncated, true);
    assert.equal(parsed.entitiesTruncated, true);
    assert.equal(parsed.entitiesByRole['unrecognized-role'], undefined);
  });

  test('marks rejected supplied entity scalars and known vCard values as truncated', () => {
    const fixtures = [
      {
        handle: 'BAD\nHANDLE',
        roles: ['registrant'],
        vcardArray: ['vcard', [['fn', {}, 'text', 'Valid Name']]],
      },
      {
        handle: 'CONTACT-1',
        roles: ['registrant'],
        vcardArray: ['vcard', [
          ['fn', {}, 'text', 'Valid Name'],
          ['email', {}, 'text', 'bad\n@example.com'],
        ]],
      },
      {
        handle: 'CONTACT-1',
        roles: ['registrant'],
        vcardArray: ['vcard', [
          ['fn', {}, 'text', 'Valid Name'],
          ['tel', {}, 'text', { unexpected: true }],
        ]],
      },
    ];
    for (const entity of fixtures) {
      const parsed = parseFixture('domain', { ldhName: 'EXAMPLE.COM', entities: [entity] });
      const registrant = requiredValue(parsed.registrant);
      assert.equal(registrant.name, 'Valid Name');
      assert.equal(registrant.truncated, true);
      assert.equal(parsed.entitiesTruncated, true);
    }

    const complete = parseFixture('domain', {
      ldhName: 'EXAMPLE.COM',
      entities: [{
        handle: 'CONTACT-1',
        roles: ['registrant'],
        vcardArray: ['vcard', [
          ['fn', {}, 'text', 'Valid Name'],
          ['email', {}, 'text', 'valid@example.com'],
          ['tel', {}, 'text', '+61 1'],
          ['adr', {}, 'text', ['', '', '1 Example St', 'Example City', 'EX', '3000', 'AU']],
        ]],
      }],
    });
    assert.equal(requiredValue(complete.registrant).address, '1 Example St, Example City, EX, 3000, AU');
    assert.equal(requiredValue(complete.registrant).truncated, false);
    assert.equal(complete.entitiesTruncated, false);
  });

  test('distinguishes empty structured addresses from rejected address evidence', () => {
    const cases: Array<{ value: unknown; truncated: boolean }> = [
      { value: Array(7).fill(''), truncated: false },
      { value: Array(7).fill('  '), truncated: false },
      { value: ['', '', 'bad\naddress', '', '', '', ''], truncated: true },
      { value: ['', '', 'x'.repeat(301), '', '', '', ''], truncated: true },
      { value: ['', '', { unexpected: true }, '', '', '', ''], truncated: true },
      { value: Array(33).fill(''), truncated: true },
      { value: Array(7).fill('x'.repeat(200)), truncated: true },
    ];
    for (const { value, truncated } of cases) {
      const source = {
        entities: [{
          handle: 'CONTACT-1', roles: ['registrant'],
          vcardArray: ['vcard', [
            ['fn', {}, 'text', 'Valid Name'],
            ['adr', {}, 'text', value],
          ]],
        }],
      };
      const before = structuredClone(source);
      for (const type of ['domain', 'ipv4', 'ipv6', 'asn'] as const) {
        const parsed = parseFixture(type, source);
        const entity = requiredValue(parsed.entitiesByRole.registrant?.[0]);
        assert.equal(entity.name, 'Valid Name');
        assert.equal(entity.truncated, truncated);
        assert.equal(parsed.entitiesTruncated, truncated);
        assert.equal(entity.address, null);
        assert.deepEqual(entity.addresses, []);
      }
      assert.deepEqual(source, before);
    }
  });

  test('caps recursive entity traversal by depth and tolerates cyclic fixture objects', () => {
    const roles = ['registrar', 'registrant', 'administrative', 'technical', 'billing', 'abuse', 'noc', 'registrant'];
    type RecursiveEntityFixture = {
      handle: string;
      roles: Array<string | undefined>;
      entities: RecursiveEntityFixture[];
    };
    const root: RecursiveEntityFixture = { handle: 'LEVEL-0', roles: [roles[0]], entities: [] };
    let cursor = root;
    for (let depth = 1; depth < roles.length; depth += 1) {
      const child = { handle: `LEVEL-${depth}`, roles: [roles[depth]], entities: [] };
      cursor.entities.push(child);
      cursor = child;
    }
    cursor.entities.push(root);

    const parsed = parseFixture('domain', { ldhName: 'EXAMPLE.COM', entities: [root] });
    assert.equal(arrayValue(requiredValue(parsed.entitiesByRole.registrar), 0).handle, 'LEVEL-0');
    assert.equal(arrayValue(requiredValue(parsed.entitiesByRole.noc), 0).handle, 'LEVEL-6');
    assert.deepEqual(
      requiredValue(parsed.entitiesByRole.registrant).map((entity: { handle: unknown }) => entity.handle),
      ['LEVEL-1'],
    );
  });

  test('renders type-appropriate bounded network and ASN metadata', () => {
    const network = parseFixture('ipv4', {
      handle: 'NET-1', name: 'Example Network', startAddress: '192.0.2.0', endAddress: '192.0.2.255',
      cidr0_cidrs: [{ v4prefix: '192.0.2.0', length: 24 }, null, { v4prefix: 'bad', length: 99 }],
    });
    const asn = parseFixture('asn', { handle: 'AS64496', startAutnum: 64496, endAutnum: 64497 });
    assert.deepEqual(network.cidrs, ['192.0.2.0/24']);
    assert.equal(asn.startAutnum, 64496);
    assert.equal(asn.endAutnum, 64497);
  });

  test('retains shared status and lifecycle metadata for domain, network, and ASN objects', () => {
    for (const type of ['domain', 'ipv4', 'ipv6', 'asn']) {
      const parsed = parseFixture(type, {
        status: ['active'],
        events: [
          { eventAction: 'registration', eventDate: '2020-01-02T03:04:05Z' },
          { eventAction: 'last changed', eventDate: '2026-06-07T08:09:10Z' },
          { eventAction: 'last update of RDAP database', eventDate: '2026-06-08T09:10:11Z' },
        ],
        notices: [{
          title: 'Object policy', type: 'object truncated due to authorization',
          description: ['Some fields were omitted.'],
        }],
      });
      assert.deepEqual(parsed.statuses, ['active'], type);
      assert.equal(parsed.lifecycle.createdDate, '2020-01-02T03:04:05Z', type);
      assert.equal(parsed.lifecycle.updatedDate, '2026-06-07T08:09:10Z', type);
      assert.equal(parsed.lifecycle.databaseUpdatedDate, '2026-06-08T09:10:11Z', type);
      assert.equal(parsed.serverTruncated, true, type);
    }
  });

  test('discloses common status/event and network CIDR caps', () => {
    const parsed = parseFixture('ipv4', {
      status: Array.from({ length: 101 }, (_, index) => `status-${index}`),
      events: Array.from({ length: 101 }, (_, index) => ({
        eventAction: 'last changed', eventDate: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
      })),
      cidr0_cidrs: Array.from({ length: 201 }, () => ({ v4prefix: '192.0.2.0', length: 24 })),
    });
    assert.equal(parsed.statuses.length, 100);
    assert.equal(parsed.statusesTruncated, true);
    assert.equal(parsed.events.length, 100);
    assert.equal(parsed.eventsTruncated, true);
    assert.equal(parsed.cidrs.length, 200);
    assert.equal(parsed.cidrsTruncated, true);
  });

  test('rejects malformed and cross-family CIDR extension entries without losing valid neighbours', () => {
    const ipv4 = parseFixture('ipv4', {
      cidr0_cidrs: [
        { v4prefix: '192.0.2.0', length: 24 },
        { v4prefix: 'not-an-address', length: 24 },
        { v6prefix: '2001:db8::', length: 32 },
      ],
    });
    const ipv6 = parseFixture('ipv6', {
      cidr0_cidrs: [
        { v6prefix: '2001:db8::', length: 32 },
        { v6prefix: 'not-an-address', length: 32 },
        { v4prefix: '192.0.2.0', length: 24 },
      ],
    });
    assert.deepEqual(ipv4.cidrs, ['192.0.2.0/24']);
    assert.deepEqual(ipv6.cidrs, ['2001:db8::/32']);
    assert.equal(ipv4.cidrsTruncated, true);
    assert.equal(ipv6.cidrsTruncated, true);
  });

  test('marks malformed conformance, redaction, variant, and CIDR containers incomplete', () => {
    const domain = parseFixture('domain', {
      rdapConformance: ['rdap_level_0', null],
      redacted: { name: 'Registry Domain ID' },
      variants: [{ relation: ['registered', null], variantNames: 'not-an-array' }],
    });
    assert.deepEqual(domain.conformance, ['rdap_level_0']);
    assert.equal(domain.conformanceTruncated, true);
    assert.deepEqual(domain.redactions, []);
    assert.equal(domain.redactionsTruncated, true);
    assert.equal(domain.variantsTruncated, true);

    const network = parseFixture('ipv4', { cidr0_cidrs: { v4prefix: '192.0.2.0', length: 24 } });
    assert.deepEqual(network.cidrs, []);
    assert.equal(network.cidrsTruncated, true);
  });

  test('normalizes conformance, language, and explicit redaction provenance', () => {
    const parsed = parseFixture('domain', {
      objectClassName: 'DOMAIN',
      ldhName: 'EXAMPLE.COM',
      lang: 'EN-AU',
      rdapConformance: ['rdap_level_0', 'RDAP_LEVEL_0', 'redacted_0'],
      redacted: [{
        name: { type: 'Registry Domain ID' },
        reason: { type: 'Server Policy' },
        method: 'Removal',
        pathLang: 'jsonpath',
        prePath: '$.handle',
      }, null, { name: 'Registrant Email', method: 'emptyValue', postPath: '$.entities[0]' }],
    });

    assert.equal(parsed.objectClassName, 'domain');
    assert.equal(parsed.language, 'en-au');
    assert.deepEqual(parsed.conformance, ['rdap_level_0', 'redacted_0']);
    assert.deepEqual(parsed.redactions[0], {
      name: 'Registry Domain ID', reason: 'Server Policy', method: 'removal',
      pathLanguage: 'jsonpath', prePath: '$.handle', postPath: null, replacementPath: null,
    });
    assert.equal(arrayValue(parsed.redactions, 1).name, 'Registrant Email');
    assert.equal(parsed.redactionsTruncated, true);
  });

  test('reports malformed supplied redaction and variant child fields', () => {
    const malformed = parseFixture('domain', {
      ldhName: 'ONE.EXAMPLE',
      redacted: [{ name: 'Registry ID', method: { bad: true } }],
      variants: [{
        relation: ['registered'],
        variantNames: [{ ldhName: 'variant.example', unicodeName: { bad: true } }],
      }],
    });
    assert.equal(malformed.redactions[0]?.name, 'Registry ID');
    assert.equal(malformed.redactions[0]?.method, null);
    assert.equal(malformed.redactionsTruncated, true);
    assert.equal(malformed.variants[0]?.variantNames[0]?.ldhName, 'variant.example');
    assert.equal(malformed.variants[0]?.variantNames[0]?.unicodeName, null);
    assert.equal(malformed.variantsTruncated, true);

    const complete = parseFixture('domain', {
      ldhName: 'ONE.EXAMPLE',
      redacted: [{ name: 'Registry ID', method: 'removal' }],
      variants: [{
        relation: ['registered'],
        variantNames: [{ ldhName: 'variant.example', unicodeName: 'variant.example' }],
      }],
    });
    assert.equal(complete.redactionsTruncated, false);
    assert.equal(complete.variantsTruncated, false);
  });

  test('bounds redaction entries and reports truncation accurately', () => {
    const exact = parseFixture('asn', {
      redacted: Array.from({ length: 100 }, (_, index) => ({ name: `Field ${index}` })),
    });
    const oversized = parseFixture('asn', {
      redacted: Array.from({ length: 101 }, (_, index) => ({ name: `Field ${index}` })),
    });
    assert.equal(exact.redactions.length, 100);
    assert.equal(exact.redactionsTruncated, false);
    assert.equal(oversized.redactions.length, 100);
    assert.equal(oversized.redactionsTruncated, true);
  });

  test('normalizes and bounds IDN variant groups', () => {
    const parsed = parseFixture('domain', {
      ldhName: 'XN--BCHER-KVA.EXAMPLE',
      variants: [{
        relation: ['REGISTERED', 'conjoined'],
        idnTable: 'German',
        variantNames: [
          { ldhName: 'XN--BCHER-KVA.EXAMPLE', unicodeName: 'bücher.example' },
          { ldhName: 'XN--BUCHER-2ZA.EXAMPLE', unicodeName: 'büchér.example' },
          null,
        ],
      }, ...Array.from({ length: 20 }, (_, index) => ({
        relation: ['unregistered'], variantNames: [{ ldhName: `VARIANT-${index}.EXAMPLE` }],
      }))],
    });

    assert.equal(parsed.variants.length, 20);
    const firstVariant = arrayValue(parsed.variants, 0);
    assert.deepEqual(firstVariant.relation, ['registered', 'conjoined']);
    assert.equal(arrayValue(firstVariant.variantNames, 0).unicodeName, 'bücher.example');
    assert.equal(parsed.variantsTruncated, true);
  });
});
