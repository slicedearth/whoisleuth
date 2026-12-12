import assert from 'node:assert/strict';
import test from 'node:test';

import { parseRdap } from '../lib/rdap.mts';
import { parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';

// Synthetic entities shaped like draft-ietf-regext-rdap-jscontact-27; reserved names only.
const card = (extra: Record<string, unknown> = {}) => ({
  '@type': 'Card', version: '2.0', kind: 'org', language: 'en',
  name: { full: 'Example Registrar Ltd' },
  organizations: { org: { name: 'Example Registrar Ltd' } },
  emails: { email: { address: 'Abuse@Registrar.Example' } },
  phones: { voice: { features: { voice: true }, number: 'tel:+1.5550100' } },
  addresses: { addr: { components: [{ kind: 'locality', value: 'Example City' }], countryCode: 'AU' } },
  localizations: { uk: { 'name/full': 'Example localized' } },
  ...extra,
});
const vcard = ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Example Registrar Ltd'], ['email', {}, 'text', 'abuse@registrar.example']]];
const domain = (entities: unknown[], conformance = ['rdap_level_0', 'jscontact']) => parseRdap('domain', {
  objectClassName: 'domain', ldhName: 'example.test', rdapConformance: conformance, entities,
});

test('a JSContact card yields the same normalised contact fields as jCard, without localizations', () => {
  const fromCard = domain([{ objectClassName: 'entity', handle: 'R-1', roles: ['registrar'], jscontact_card: card() }]);
  const fromJcard = domain([{ objectClassName: 'entity', handle: 'R-1', roles: ['registrar'], vcardArray: vcard }], ['rdap_level_0']);
  const registrar = fromCard?.entitiesByRole.registrar?.[0];
  assert.equal(registrar?.name, 'Example Registrar Ltd');
  assert.deepEqual(registrar?.organizations, ['Example Registrar Ltd']);
  assert.deepEqual(registrar?.emails, ['abuse@registrar.example']);
  assert.deepEqual(registrar?.phones, ['tel:+1.5550100']);
  assert.deepEqual(registrar?.addresses, ['Example City, AU']);
  assert.equal(registrar?.contactSource, 'jscontact');
  assert.equal(registrar?.truncated, false);
  assert.equal(JSON.stringify(registrar).includes('localized'), false);
  // jCard output is unchanged and unmarked.
  const legacy = fromJcard?.entitiesByRole.registrar?.[0];
  assert.equal(legacy?.contactSource, undefined);
  assert.equal(legacy?.email, 'abuse@registrar.example');
  assert.deepEqual(fromCard?.conformance, ['rdap_level_0', 'jscontact']);
});

test('one entity carrying both representations keeps its independent facts and reads neither contact', () => {
  const parsed = domain([{ objectClassName: 'entity', handle: 'R-2', roles: ['registrar'], vcardArray: vcard, jscontact_card: card(),
    publicIds: [{ type: 'IANA Registrar ID', identifier: '9999' }] }]);
  const registrar = parsed?.entitiesByRole.registrar?.[0];
  assert.equal(registrar?.contactSource, 'conflicting');
  assert.equal(registrar?.truncated, true);
  assert.equal(registrar?.name, null);
  assert.deepEqual(registrar?.emails, []);
  assert.equal(registrar?.handle, 'R-2');
  assert.deepEqual(registrar?.publicIds, [{ type: 'IANA Registrar ID', identifier: '9999' }]);
});

test('a response whose entities use different representations is flagged, and no contact value is usable', () => {
  const ids = [{ type: 'IANA Registrar ID', identifier: '9999' }];
  // Nested: a jCard registrar containing a JSContact abuse contact.
  const nested = domain([
    { objectClassName: 'entity', handle: 'R-3', roles: ['registrar'], publicIds: ids, vcardArray: vcard,
      entities: [{ objectClassName: 'entity', handle: 'A-3', roles: ['abuse'], jscontact_card: card({ name: { full: 'Example Abuse Desk' } }) }] },
  ]);
  assert.equal(nested?.contactRepresentationsMixed, true);
  const registrar = nested?.entitiesByRole.registrar?.[0];
  const abuse = nested?.entitiesByRole.abuse?.[0];
  for (const entity of [registrar, abuse]) {
    assert.equal(entity?.contactSource, 'mixed_response');
    assert.equal(entity?.truncated, true);
    assert.equal(entity?.name, null);
    assert.deepEqual([entity?.emails, entity?.phones, entity?.organizations, entity?.addresses], [[], [], [], []]);
  }
  // Independent facts remain.
  assert.equal(registrar?.handle, 'R-3');
  assert.deepEqual(registrar?.roles, ['registrar']);
  assert.deepEqual(registrar?.publicIds, ids);
  assert.equal(abuse?.handle, 'A-3');
  assert.equal(nested?.entitiesTruncated, true);
  // Sibling entities at the same level are the same response-level conflict.
  const siblings = domain([
    { objectClassName: 'entity', handle: 'R-4', roles: ['registrar'], vcardArray: vcard },
    { objectClassName: 'entity', handle: 'T-4', roles: ['technical'], jscontact_card: card() },
  ]);
  assert.equal(siblings?.contactRepresentationsMixed, true);
  assert.equal(siblings?.entitiesByRole.technical?.[0]?.contactSource, 'mixed_response');
  // An entity with no contact representation is not altered by the response-level conflict.
  const bare = domain([
    { objectClassName: 'entity', handle: 'R-5', roles: ['registrar'], vcardArray: vcard },
    { objectClassName: 'entity', handle: 'T-5', roles: ['technical'], jscontact_card: card() },
    { objectClassName: 'entity', handle: 'N-5', roles: ['noc'] },
  ]);
  assert.equal(bare?.entitiesByRole.noc?.[0]?.contactSource, undefined);
  assert.equal(bare?.entitiesByRole.noc?.[0]?.truncated, false);
  // The same parser serves IP network responses.
  const network = parseRdap('ipv4', { objectClassName: 'ip network', handle: 'NET-1', startAddress: '192.0.2.0', endAddress: '192.0.2.255', ipVersion: 'v4',
    entities: [{ objectClassName: 'entity', handle: 'O-1', roles: ['registrant'], vcardArray: vcard },
      { objectClassName: 'entity', handle: 'AB-1', roles: ['abuse'], jscontact_card: card() }] });
  assert.ok(network);
  assert.equal((network as { contactRepresentationsMixed?: true }).contactRepresentationsMixed, true);
});

test('the entity-level and response-level conflicts are reported separately', () => {
  // Entity-level only: one entity carries both; no other entity uses a representation.
  const entityOnly = domain([{ objectClassName: 'entity', handle: 'R-6', roles: ['registrar'], vcardArray: vcard, jscontact_card: card() }]);
  assert.equal(entityOnly?.entitiesByRole.registrar?.[0]?.contactSource, 'conflicting');
  assert.equal(entityOnly?.contactRepresentationsMixed, true);
  // A single representation across entities is never flagged.
  const single = domain([
    { objectClassName: 'entity', handle: 'R-7', roles: ['registrar'], jscontact_card: card() },
    { objectClassName: 'entity', handle: 'A-7', roles: ['abuse'], jscontact_card: card({ name: { full: 'Example Abuse Desk' } }) },
  ]);
  assert.equal(single?.contactRepresentationsMixed, undefined);
  assert.equal(single?.entitiesByRole.abuse?.[0]?.name, 'Example Abuse Desk');
  // Mixed response with an entity that itself carries both keeps the stronger entity-level label.
  const both = domain([
    { objectClassName: 'entity', handle: 'R-8', roles: ['registrar'], vcardArray: vcard, jscontact_card: card() },
    { objectClassName: 'entity', handle: 'A-8', roles: ['abuse'], jscontact_card: card() },
  ]);
  assert.equal(both?.entitiesByRole.registrar?.[0]?.contactSource, 'conflicting');
  assert.equal(both?.entitiesByRole.abuse?.[0]?.contactSource, 'mixed_response');
});

test('malformed, unknown, oversized and redacted JSContact content is marked rather than read as absence', () => {
  const wrongVersion = domain([{ objectClassName: 'entity', handle: 'R-4', roles: ['registrar'], jscontact_card: card({ version: '1.0' }) }]);
  assert.equal(wrongVersion?.entitiesByRole.registrar?.[0]?.truncated, true);
  assert.equal(wrongVersion?.entitiesByRole.registrar?.[0]?.name, null);
  const notObject = domain([{ objectClassName: 'entity', handle: 'R-5', roles: ['registrar'], jscontact_card: 'card' }]);
  assert.equal(notObject?.entitiesByRole.registrar?.[0]?.truncated, true);
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`e${index}`, { address: `user${index}@registrar.example` }]));
  const oversized = domain([{ objectClassName: 'entity', handle: 'R-6', roles: ['registrar'], jscontact_card: card({ emails: many, unknownProperty: { nested: true } }) }]);
  const entity = oversized?.entitiesByRole.registrar?.[0];
  assert.equal(entity?.emails.length, 8);
  assert.equal(entity?.truncated, true);
  // A redacted contact is published as removed: no value, not truncated, and the redaction stays visible.
  const redacted = parseRdap('domain', {
    objectClassName: 'domain', ldhName: 'example.test', rdapConformance: ['rdap_level_0', 'jscontact', 'redacted'],
    entities: [{ objectClassName: 'entity', handle: 'REG-7', roles: ['registrant'], jscontact_card: { '@type': 'Card', version: '2.0', name: { full: '' } } }],
    redacted: [{ name: { type: 'Registrant Email' }, prePath: '$.entities[?(@.roles[0]==\'registrant\')].jscontact_card.emails', method: 'removal' }],
  });
  const registrant = redacted?.entitiesByRole.registrant?.[0];
  assert.equal(registrant?.email, null);
  assert.equal(registrant?.truncated, false);
  assert.equal(redacted?.redactions.length, 1);
  assert.equal(redacted?.redactions[0]?.method, 'removal');
});

test('conformance signals are listed as published, and noJcard on one resource is not a support verdict', () => {
  const parsed = domain([{ objectClassName: 'entity', handle: 'R-8', roles: ['registrar'], jscontact_card: card() }], ['rdap_level_0', 'jscontact', 'noJcard']);
  assert.deepEqual(parsed?.conformance, ['rdap_level_0', 'jscontact', 'nojcard']);
  const withoutSignal = domain([{ objectClassName: 'entity', handle: 'R-9', roles: ['registrar'], jscontact_card: card() }], ['rdap_level_0']);
  assert.equal(withoutSignal?.entitiesByRole.registrar?.[0]?.name, 'Example Registrar Ltd');
});

test('the Lookup response contract withholds conflicting or mixed contact data, including role aliases', () => {
  const body = (contactSource: unknown) => ({
    query: 'example.test', type: 'domain', registrableDomain: 'example.test',
    rdap: { parsed: { entitiesByRole: { registrar: [{ handle: 'R-1', roles: ['registrar'], name: 'Example Registrar Ltd', ...(contactSource === undefined ? {} : { contactSource }) }] } } },
    whois: { parsed: {} }, diagnostics: {}, availability: { state: 'registered', domain: 'example.test' },
  });
  assert.equal(parseLookupHttpResponse(body('jscontact')).ok, true);
  assert.equal(parseLookupHttpResponse(body('conflicting')).ok, false);
  assert.equal(parseLookupHttpResponse(body('mixed_response')).ok, false);
  const withheld = body('conflicting');
  const contact = withheld.rdap.parsed.entitiesByRole.registrar[0]!;
  const parsed = { entitiesByRole: { registrar: [{ ...contact, name: null }] }, contactRepresentationsMixed: true };
  assert.equal(parseLookupHttpResponse({ ...withheld, rdap: { parsed } }).ok, true);
  assert.equal(parseLookupHttpResponse({ ...withheld, rdap: { parsed: { ...parsed, registrar: { ...contact, contactSource: undefined } } } }).ok, false);
  assert.equal(parseLookupHttpResponse(body(undefined)).ok, true);
  assert.equal(parseLookupHttpResponse(body('jcard')).ok, false);
});

test('console key facts and the CLI terminal view read a JSContact registrar through the shared parser', async () => {
  const { buildLookupKeyFacts } = await import('../lib/lookup-key-facts.mts');
  const { formatTerminalLookup } = await import('../cli/formatters/terminal.mts');
  const parsed = domain([{ objectClassName: 'entity', handle: 'R-10', roles: ['registrar'], jscontact_card: card() }]);
  const document = {
    query: 'example.test', type: 'domain', registrableDomain: 'example.test',
    rdap: { fetchedAt: '2026-12-01T00:00:00.000Z', parsed }, whois: { parsed: {} },
    diagnostics: { rdap: { status: 'success' } }, availability: { state: 'registered', domain: 'example.test' },
  };
  const registrar = buildLookupKeyFacts(document).find(item => item.id === 'registration.registrar');
  assert.equal(registrar?.value, 'Example Registrar Ltd');
  assert.equal(registrar?.source, 'Registry RDAP');
  assert.match(formatTerminalLookup(document as never), /Example Registrar Ltd/u);
});

test('the CLI terminal view and key facts withhold contacts from a mixed response but keep the handle', async () => {
  const { buildLookupKeyFacts } = await import('../lib/lookup-key-facts.mts');
  const { formatTerminalLookup } = await import('../cli/formatters/terminal.mts');
  const parsed = domain([
    { objectClassName: 'entity', handle: 'R-11', roles: ['registrar'], vcardArray: vcard,
      entities: [{ objectClassName: 'entity', handle: 'A-11', roles: ['abuse'], jscontact_card: card() }] },
  ]);
  const document = {
    query: 'example.test', type: 'domain', registrableDomain: 'example.test',
    rdap: { fetchedAt: '2026-12-01T00:00:00.000Z', parsed }, whois: { parsed: {} },
    diagnostics: { rdap: { status: 'success' } }, availability: { state: 'registered', domain: 'example.test' },
  };
  const output = formatTerminalLookup(document as never);
  assert.match(output, /RDAP contacts\s+Withheld · the response mixes jCard and JSContact/u);
  assert.doesNotMatch(output, /Example Registrar Ltd/u);
  assert.notEqual(buildLookupKeyFacts(document).find(item => item.id === 'registration.registrar')?.value, 'Example Registrar Ltd');
});
