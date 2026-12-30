import assert from 'node:assert/strict';
import { REGISTRAR_REPORTING_ROUTE_CATALOGUE } from '../packages/investigation/registrar-reporting-routes.mts';
import { describe, test } from 'node:test';

import {
  createLookupViewModel,
  parseLookupHttpResponse,
  type JsonObject,
  type LookupHttpResponse,
} from '../lib/lookup-response-contract.mts';
import { buildLookupKeyFacts, lookupKeyFactProvenance } from '../lib/lookup-key-facts.mts';
import { buildRegistryInsights } from '../lib/registry-insights.mts';
import { caseEvidenceIncomparableReasons, compareCaseEvidence, openOrCreateCase, updateCase } from '../packages/cases/case-model.mts';
import {
  buildLookupRouteAnalysis,
  projectLookupSources, projectLookupProfile, projectLookupDecision,
  latestLookupTimestamp,
} from '../frontend/src/lib/analysis/lookup-route-analysis.ts';
import {
  THREAT_INTELLIGENCE_CONTRACT_VERSION,
  THREAT_INTELLIGENCE_ENVELOPE_VERSION,
  THREAT_INTELLIGENCE_SCHEMA,
} from '../lib/threat-intelligence-types.mts';
import { buildFixtureRegistrarStanding as buildRegistrarStanding } from './registrar-standing-fixture.mts';
import { LOOKUP_INVESTIGATION_BRIEF_VERSION } from '../packages/contracts/investigation-portability.mts';
import { RISK_MODEL_VERSION } from '../packages/analysis/risk-scoring.mts';

function response(overrides: Partial<LookupHttpResponse> = {}): LookupHttpResponse {
  return {
    query: 'portal.example.test',
    type: 'domain',
    inputHostname: 'portal.example.test',
    registrableDomain: 'example.test',
    isSubdomain: true,
    observedAt: '2026-07-01T01:00:00.000Z',
    rdap: {
      fetchedAt: '2026-07-01T01:02:00.000Z',
      parsed: {
        domain: 'EXAMPLE.TEST',
        registrar: { name: 'Example Registrar' },
        createdDate: '2024-01-01T00:00:00.000Z',
      },
    },
    whois: {
      parsed: {
        domainName: 'EXAMPLE.TEST',
        registrar: 'Example Registrar',
        contactsByRole: {},
      },
      chain: [],
    },
    availability: {
      applicable: true,
      domain: 'example.test',
      state: 'registered',
      confidence: 'high',
      deepScanComplete: false,
      dns: {
        source: 'dns',
        status: 'success',
        complete: true,
        observedAt: '2026-07-01T01:03:00.000Z',
        records: { a: ['192.0.2.10'], mx: [] },
      },
      http: {
        source: 'http',
        status: 'success',
        observedAt: '2026-07-01T01:04:00.000Z',
        response: { status: 200 },
      },
      tls: {
        source: 'tls',
        status: 'success',
        observedAt: '2026-07-01T01:05:00.000Z',
        certificate: {},
      },
    },
    diagnostics: {
      rdap: { status: 'success', fetchedAt: '2026-07-01T01:02:00.000Z' },
      whois: { status: 'complete', queriedAt: '2026-07-01T01:01:00.000Z' },
      availability: { status: 'complete' },
    },
    ...overrides,
  };
}

describe('Lookup route analysis', () => {
  test('a registration alone does not claim the reference or page comparisons ran', () => {
    const result = response({ availability: { applicable: true, state: 'registered', domain: 'example.test', source: 'rdap' } });
    const review = buildLookupRouteAnalysis({
      now: '2026-08-01T00:00:00.000Z', result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'fast',
    });
    assert.deepEqual(review.risk?.evidenceQuality.observedFamilies, ['registration']);
    assert.equal(review.caseEvidence.idnReferenceMatch, null);
    assert.equal(review.caseEvidence.pageBaselineMatch, null);
  });

  test('the Case handoff cannot promote a truncated lifecycle or a repeated decision value', () => {
    const result = response({ observedAt: '2026-07-01T01:05:00.000Z' });
    const analyse = () => buildLookupRouteAnalysis({
      now: '2026-08-01T00:00:00.000Z', result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'deep',
    });
    Object.assign(result.availability, { source: 'rdap', createdDate: '2024-01-01' });
    const parsed = result.rdap.parsed!;
    Object.assign(parsed, { lifecycle: { expiryDate: '2030-01-01' } });
    assert.equal(analyse().caseEvidence.createdDate, '2024-01-01T00:00:00.000Z');
    assert.equal(analyse().caseEvidence.expiryDate, '2030-01-01');
    Object.assign(parsed, { eventsTruncated: true });
    const limited = analyse();
    assert.equal(limited.caseEvidence.createdDate, null);
    assert.equal(limited.caseEvidence.expiryDate, null);
    assert.equal(limited.checkpointFacts.find(item => item.field === 'registration.created')?.completeness, 'partial');
  });

  describe('a Case snapshot keeps registration values only from a publication for its domain', () => {
    const at = '2026-07-01T01:02:00.000Z';
    const dates = { createdDate: '2020-01-01T00:00:00.000Z', expiryDate: '2030-01-01T00:00:00.000Z' };
    type Source = 'rdap' | 'whois';
    const directoryChain = ['whois.iana.org', 'whois.registry.example'].map(server => ({ server, queriedAt: at }));
    const published = (id: Source, name: string | undefined, registrar = 'Published Registrar', extra: JsonObject = {}): JsonObject => ({
      ...dates, registrar: id === 'rdap' ? { name: registrar } : registrar,
      ...(name === undefined ? {} : { [id === 'rdap' ? 'domain' : 'domainName']: name }),
      ...(id === 'whois' ? { registrationStatus: 'registered', chainStatus: 'complete' } : {}), ...extra });
    const repeated = (source?: Source): JsonObject => ({ registrar: { name: 'Published Registrar' }, ...dates,
      createdDateIso: dates.createdDate, expiryDateIso: dates.expiryDate, privacyProtected: true, ...(source ? { source } : {}) });
    const analyse = (publications: Partial<Record<Source, JsonObject>>, availability: JsonObject = {}, sourceDiagnostics: Partial<Record<Source, JsonObject>> = {}, observedAt = at, registrableDomain = 'example.test') => {
      const admitted = parseLookupHttpResponse({
        query: 'portal.example.test', type: 'domain', inputHostname: 'portal.example.test', registrableDomain, generatedAt: '2026-07-03T00:00:00.000Z',
        rdap: publications.rdap ? { upstreamStatus: 200, fetchedAt: observedAt, parsed: publications.rdap } : { parsed: null },
        whois: { parsed: publications.whois ?? null, chain: publications.whois?.abuseContactHops ? directoryChain : [] },
        availability: { applicable: true, domain: 'example.test', state: 'registered', confidence: 'high', ...availability },
        diagnostics: { rdap: publications.rdap ? { status: 'success', fetchedAt: observedAt, ...sourceDiagnostics.rdap } : { status: 'error' },
          whois: publications.whois ? { status: 'complete', queriedAt: observedAt, ...sourceDiagnostics.whois } : { status: 'skipped' }, availability: { status: 'complete' } },
      });
      assert.ok(admitted.ok);
      return { keyFacts: buildLookupKeyFacts(admitted.value), ...buildLookupRouteAnalysis({ now: '2026-07-04T00:00:00.000Z', result: admitted.value,
        lookupView: createLookupViewModel(admitted.value), profile: null, task: 'general', completedLookupDepth: 'deep' }) };
    };
    const snapshot = (...input: Parameters<typeof analyse>) => analyse(...input).caseEvidence;
    const registration = ({ registrar, createdDate, expiryDate, privacyProtected }: ReturnType<typeof snapshot>) => [registrar, createdDate, expiryDate, privacyProtected];

    test('each response destination belongs to its own publication, including the referral and repeated contact', () => {
      for (const source of ['rdap', 'whois'] as const) for (const domain of ['example.test', 'portal.example.test', 'other.test', undefined]) {
        const matched = domain === 'example.test';
        const rdap = published('rdap', source === 'rdap' ? domain : 'example.test', 'R', { abuse: { email: 'registry@host.test', abuseContactOf: 'publisher' } });
        const whois = published('whois', source === 'whois' ? domain : 'example.test', 'W', { abuseEmail: 'directory@host.test', abuseContactHops: { email: 1 } });
        const referral = published('rdap', domain, 'Referral', { abuse: { email: 'referral@host.test', abuseContactOf: 'publisher' } });
        const result = {
          ...response(),
          rdap: { parsed: rdap, fetchedAt: at, registrarRdap: { parsed: referral, fetchedAt: at } }, whois: { parsed: whois, chain: directoryChain },
          diagnostics: { ...response().diagnostics, rdap: { status: 'success', fetchedAt: at, registrar: { status: 'success', fetchedAt: at } } },
          registryInsights: buildRegistryInsights({
            rdapParsed: rdap, rdapStatus: 'success', rdapFetchedAt: at,
            registrarRdapParsed: referral, registrarRdapStatus: 'success', registrarRdapFetchedAt: at,
            whoisParsed: whois, whoisStatus: 'complete', whoisQueriedAt: at,
          }),
        };
        Object.assign(result.availability, { source, abuse: { email: 'fallback@host.test' }, registrant: { email: 'owner@host.test' } });
        const admitted = parseLookupHttpResponse(JSON.parse(JSON.stringify(result)));
        assert.ok(admitted.ok);
        const review = buildLookupRouteAnalysis({ now: at, result: admitted.value, lookupView: createLookupViewModel(admitted.value),
          profile: null, task: 'general', completedLookupDepth: 'deep' });
        const contacts = review.abuseRecipientResolution.recipients.map(item => item.contact);
        assert.equal(contacts.includes('registry@host.test'), source !== 'rdap' || matched);
        assert.equal(contacts.includes('directory@host.test'), source !== 'whois' || matched);
        assert.equal(contacts.includes('referral@host.test'), matched);
        // The decision's own copy names no publisher, so it adds no destination.
        assert.equal(contacts.includes('fallback@host.test'), false);
        assert.equal(Boolean(review.outreach), matched);
      }
    });

    test('a retained contact without a recorded holder supplies no destination, and valid sources are kept', () => {
      const address = 'desk@host.test';
      type Position = Readonly<{ abuseContactHops?: { email: number | string | null } }>;
      const position = (email: number | string | null): Position => ({ abuseContactHops: { email } });
      const destinations = (deep: boolean, holder: string | undefined, whoisDomain: string, rdapDomain = 'example.test', recorded = position(1)) => {
        const abuse = { email: address, ...(holder ? { abuseContactOf: holder } : {}) };
        const rdap = published('rdap', rdapDomain, 'R', { abuse, entitiesByRole: { abuse: [abuse] } });
        const whois = published('whois', whoisDomain, 'W', { abuseEmail: address, ...recorded });
        const result = { ...response(), rdap: { parsed: rdap, fetchedAt: at }, whois: { parsed: whois, chain: directoryChain },
          // Routes written before the holder was recorded named the publisher as the recipient.
          ...(deep ? { registryInsights: { ...buildRegistryInsights({ rdapParsed: rdap, whoisParsed: whois }, { version: 1 }), version: 3 } } : {}) };
        Object.assign(result.availability, { source: 'rdap', abuse: { email: address } });
        const admitted = parseLookupHttpResponse(JSON.parse(JSON.stringify(result)));
        if (!admitted.ok) return null;
        const view = createLookupViewModel(admitted.value);
        // The contact itself stays readable in its own publication.
        assert.equal((view.rdapParsed.abuse as JsonObject).email, address);
        assert.equal(view.whoisParsed.abuseEmail, address);
        return buildLookupRouteAnalysis({ now: at, result: admitted.value, lookupView: view, profile: null, task: 'general',
          completedLookupDepth: deep ? 'deep' : 'fast' }).abuseRecipientResolution.recipients.map(item => [item.kind, item.source]);
      };
      const rdap = 'Registry RDAP abuse entity', whois = ['registrar', 'WHOIS registrar abuse fields'];
      for (const deep of [true, false]) {
        for (const holder of [undefined, 'unresolved']) {
          assert.deepEqual(destinations(deep, holder, 'other.test'), [], `${deep} ${holder}`);
          assert.deepEqual(destinations(deep, holder, 'example.test'), [whois], `${deep} ${holder}`);
        }
        assert.deepEqual(destinations(deep, 'publisher', 'other.test'), [['registry', rdap]]);
        assert.deepEqual(destinations(deep, 'registrar', 'other.test'), [['registrar', rdap]]);
        assert.deepEqual(destinations(deep, 'registrar', 'example.test', 'other.test'), [whois]);
        assert.equal(destinations(deep, 'someone-else', 'example.test'), null);
        // The IANA answer, an answer that did not name the domain and a position outside the chain offer nothing.
        for (const hop of [0, null, 2]) assert.deepEqual(destinations(deep, 'unresolved', 'example.test', 'example.test', position(hop)), [], String(hop));
        for (const hop of [-1, 1.5, 7, '1']) assert.equal(destinations(deep, 'unresolved', 'example.test', 'example.test', position(hop)), null, String(hop));
        // A record from before the position was kept does not have the field at all.
        assert.deepEqual(destinations(deep, 'unresolved', 'example.test', 'example.test', {}), []);
      }
    });

    test('a draft needs a complete answer with its own accepted time, whatever the stored insights say', () => {
      type Part = 'rdap' | 'referral' | 'whois';
      type Change = Readonly<{ answer?: JsonObject; parsed?: JsonObject; diagnostic?: JsonObject; time?: unknown }>;
      const generatedAt = '2026-07-03T00:00:00.000Z', stored = '2026-07-02T00:00:00.000Z';
      const own: Readonly<Record<Part, readonly [string, string, string]>> = {
        rdap: ['registry', 'registry@host.test', '2026-07-01T01:02:01.000Z'],
        referral: ['registrar', 'referral@host.test', '2026-07-01T01:02:02.000Z'],
        whois: ['registrar', 'directory@host.test', '2026-07-01T01:02:03.000Z'],
      };
      const offered = (deep: boolean, changes: Partial<Record<Part, Change>>) => {
        const time = (part: Part) => { const change = changes[part]; return change && 'time' in change ? change.time : own[part][2]; };
        const abuse = (part: Part) => ({ email: own[part][1], abuseContactOf: 'publisher' });
        const rdap = published('rdap', 'example.test', 'R', { abuse: abuse('rdap'), ...changes.rdap?.parsed });
        const referral = published('rdap', 'example.test', 'R', { abuse: abuse('referral'), ...changes.referral?.parsed });
        const whois = published('whois', 'example.test', 'W', { abuseEmail: own.whois[1], abuseContactHops: { email: 1 }, ...changes.whois?.parsed });
        const admitted = parseLookupHttpResponse(JSON.parse(JSON.stringify({
          ...response({ generatedAt }),
          rdap: { fetchedAt: time('rdap'), parsed: rdap, ...changes.rdap?.answer, registrarRdap: { fetchedAt: time('referral'), parsed: referral, ...changes.referral?.answer } },
          whois: { parsed: whois, chain: [{ server: 'whois.iana.org', queriedAt: at }, { server: 'whois.registry.example', queriedAt: time('whois') }], ...changes.whois?.answer },
          diagnostics: { availability: { status: 'complete' }, whois: { status: 'complete', ...changes.whois?.diagnostic },
            rdap: { status: 'success', ...changes.rdap?.diagnostic, registrar: { status: 'success', ...changes.referral?.diagnostic } } },
          // Every stored route and time looks usable.
          ...(deep ? { registryInsights: { ...buildRegistryInsights({ rdapParsed: rdap, rdapStatus: 'success', rdapFetchedAt: stored,
            registrarRdapParsed: referral, registrarRdapStatus: 'success', registrarRdapFetchedAt: stored, whoisParsed: whois, whoisStatus: 'complete', whoisQueriedAt: stored }),
          abuseRouting: Object.values(own).map(([kind, contact]) => ({ kind, contact, channel: 'email', source: 'Registry RDAP abuse entity', observedAt: stored })) } } : {}),
        })));
        assert.ok(admitted.ok);
        const review = buildLookupRouteAnalysis({ now: generatedAt, result: admitted.value, lookupView: createLookupViewModel(admitted.value), profile: null,
          task: 'acquisition', completedLookupDepth: deep ? 'deep' : 'fast' });
        const contacts = review.acquisitionDueDiligence!.items.find(item => item.id === 'contacts')!;
        return { routes: review.abuseRecipientResolution.recipients.map(item => [item.kind, item.contact, item.observedAt].join(' ')).sort(), contacts };
      };
      const expected = (...parts: Part[]) => parts.map(part => own[part].join(' ')).sort();
      const parts: readonly Part[] = ['rdap', 'referral', 'whois'];
      const limits: readonly Change[] = [
        { answer: { complete: false } }, { answer: { truncated: true } }, { parsed: { complete: false } }, { parsed: { truncated: true } },
        { diagnostic: { complete: false } }, { diagnostic: { truncated: true } }, { diagnostic: { status: 'partial' } },
        { time: undefined }, { time: null }, { time: 'yesterday' }, { time: '2026-07-03T00:00:00.001Z' },
      ];
      for (const deep of [true, false]) {
        assert.deepEqual(offered(deep, {}).routes, expected(...parts));
        for (const part of parts) for (const change of limits) {
          const { routes, contacts } = offered(deep, { [part]: change }), kept = parts.filter(other => other !== part);
          const label = `${deep ? 'deep' : 'fast'} ${part} ${JSON.stringify(change)}`;
          assert.deepEqual(routes, expected(...kept), label);
          if (deep) assert.match(contacts.label, new RegExp(`^${kept.length} `, 'u'), label);
        }
        // An entity that was left out could be another registrar, and a shortened contact is not the published one.
        assert.deepEqual(offered(deep, { rdap: { parsed: { entitiesTruncated: true } } }).routes, expected('referral', 'whois'));
        assert.deepEqual(offered(deep, { whois: { parsed: { fieldsTruncated: ['abuseEmail'] } } }).routes, expected('rdap', 'referral'));
        // A failure or conflict at another server does not limit what the registry's own WHOIS answer published.
        const servers = { authoritativeHop: 'whois.registry.example', failedHop: null, conflictingHop: null };
        const partly = (limit: JsonObject, answer: JsonObject = {}): Change =>
          ({ answer, parsed: { ...servers, ...limit, chainStatus: 'partial' }, diagnostic: { ...servers, ...limit, status: 'partial' } });
        for (const field of ['failedHop', 'conflictingHop']) {
          assert.deepEqual(offered(deep, { whois: partly({ [field]: 'whois.registrar.example' }) }).routes, expected(...parts), field);
          assert.deepEqual(offered(deep, { whois: partly({ [field]: 'whois.registrar.example' }, { truncated: true }) }).routes, expected('rdap', 'referral'), field);
          assert.deepEqual(offered(deep, { whois: partly({ [field]: 'whois.registry.example' }) }).routes, expected('rdap', 'referral'), field);
        }
        // The summary counts only what is offered.
        const none = offered(deep, { rdap: { time: null }, referral: { time: null }, whois: { time: null } });
        assert.deepEqual(none.routes, []);
        assert.notEqual(none.contacts.state, 'observed');
      }
    });

    test('a lone publication must name the domain, including where the decision repeats it', () => {
      for (const id of ['rdap', 'whois'] as const) {
        for (const decision of [{}, repeated(id), repeated()]) {
          const matching = snapshot({ [id]: published(id, 'example.test') }, decision);
          assert.deepEqual(registration(matching), ['Published Registrar', dates.createdDate, dates.expiryDate, decision.privacyProtected ?? null]);
          assert.deepEqual(snapshot({ [id]: published(id, 'EXAMPLE.TEST.') }, decision), matching);
          assert.deepEqual(snapshot({ [id]: published(id, 'example.test') }, decision, {}, at, 'EXAMPLE.TEST.'), matching);
          for (const name of ['other.test', 'portal.example.test', 'https://example.test', undefined]) {
            const unbound = snapshot({ [id]: published(id, name) }, decision);
            assert.deepEqual(registration(unbound), [null, null, null, null], `${id} ${name} ${decision.source}`);
            // The registration decision and scores are not re-evaluated here.
            assert.deepEqual([unbound.availability, unbound.riskScore, unbound.opportunityScore, unbound.capturedAt],
              [matching.availability, matching.riskScore, matching.opportunityScore, matching.capturedAt]);
          }
        }
      }
    });

    test('a matching source or an independent decision value is kept when another publication is not for the domain', () => {
      const later = { createdDate: '2021-01-01T00:00:00.000Z', expiryDate: '2031-01-01T00:00:00.000Z' };
      for (const name of ['other.test', undefined]) {
        for (const [id, other] of [['rdap', 'whois'], ['whois', 'rdap']] as const) {
          const mixed = snapshot({ [id]: published(id, name), [other]: published(other, 'example.test', 'Matching Registrar', later) }, repeated(id));
          assert.deepEqual(registration(mixed), ['Matching Registrar', later.createdDate, later.expiryDate, null], `${id} ${name}`);
        }
        const independent = snapshot({ rdap: published('rdap', name) }, { registrar: { name: 'Independent Registrar' }, privacyProtected: false });
        assert.deepEqual(registration(independent), ['Independent Registrar', null, null, false]);
      }
      // An older decision whose publication was not retained still describes its own domain.
      assert.equal(snapshot({ rdap: {} }, repeated('rdap')).registrar, 'Published Registrar');
    });

    test('dates recovered after a failed WHOIS referral still need a publication for the domain', () => {
      const hops = { authoritativeHop: 'whois.registry.example', failedHop: 'whois.registrar.example', conflictingHop: null };
      const recovered = (name?: string, limit: JsonObject = {}) => snapshot({ whois: published('whois', name, 'Published Registrar', { ...hops, chainStatus: 'partial' }) },
        repeated('whois'), { whois: { status: 'partial', ...hops, ...limit } });
      assert.deepEqual(registration(recovered('example.test')), ['Published Registrar', dates.createdDate, dates.expiryDate, true]);
      for (const name of ['other.test', undefined]) assert.deepEqual(registration(recovered(name)), [null, null, null, null]);
      for (const limit of [{ complete: false }, { truncated: true }]) assert.equal(recovered('example.test', limit).registrar, null);
      // RDAP has no such referral, so the same fields do not excuse a partial RDAP answer.
      assert.equal(snapshot({ rdap: published('rdap', 'example.test', 'Published Registrar', { ...hops, chainStatus: 'partial' }) },
        repeated('rdap'), { rdap: { status: 'partial', ...hops } }).registrar, null);
    });

    test('the graph calls a registrar link complete only when nothing limits the registrar', () => {
      const link = (answer: JsonObject, publication: JsonObject = {}, diagnostic: JsonObject = {}) => {
        const result = response();
        Object.assign(result.rdap, answer);
        Object.assign(result.rdap.parsed!, publication);
        Object.assign(result.diagnostics!.rdap!, diagnostic);
        return buildLookupRouteAnalysis({ now: '2026-07-04T00:00:00.000Z', result, lookupView: createLookupViewModel(result), profile: null,
          task: 'general', completedLookupDepth: 'deep' }).lookupAssetGraph.edges.find(edge => edge.kind === 'registered-via')?.completeness;
      };
      const complete = { complete: true };
      for (const publication of [{}, { entitiesTruncated: true, truncatedEntityRoles: ['technical'] }, { nameserversTruncated: true }]) {
        assert.equal(link(complete, publication), 'complete', JSON.stringify(publication));
      }
      for (const publication of rdapGaps) assert.equal(link(complete, publication), 'partial', JSON.stringify(publication));
      for (const diagnostic of sourceGaps) assert.equal(link(complete, {}, diagnostic), 'partial', JSON.stringify(diagnostic));
      assert.equal(link({}), 'unknown');
    });

    const rdapGaps: JsonObject[] = [{ serverTruncated: true }, { entitiesTruncated: true, truncatedEntityRoles: ['registrar'] }];
    const whoisGaps: JsonObject[] = [{ fieldsTruncated: ['registrar'] }];
    const sourceGaps: JsonObject[] = [{ status: 'partial' }, { status: 'error' }, { complete: false }, { truncated: true }];

    test('the headline and key facts use only a publication for the domain and qualify an incomplete value', () => {
      const shown = (...input: Parameters<typeof analyse>) => {
        const { keyFacts, lookupSummary } = analyse(...input);
        const headline = lookupSummary.facts.find(fact => fact.label === 'Registrar')!;
        const fact = keyFacts.find(item => item.id === 'registration.registrar')!;
        return [headline.value === '—' ? null : [headline.value, headline.provenance.sources[0], headline.provenance.completeness].join(' · '),
          fact.value === null ? null : `${fact.value} · ${lookupKeyFactProvenance(fact)}`];
      };
      const RDAP = 'RDAP Registrar · Registry RDAP · success', WHOIS = 'WHOIS Registrar · WHOIS · complete';
      const rdap = (name: string | undefined, extra: JsonObject = {}) => published('rdap', name, 'RDAP Registrar', extra);
      const whois = (name: string | undefined) => published('whois', name, 'WHOIS Registrar');
      const decided = (source: Source | undefined, registrar: string) => ({ ...repeated(source), registrar: { name: registrar } });
      for (const decision of [{}, decided('rdap', 'RDAP Registrar'), decided(undefined, 'RDAP Registrar')]) {
        const label = JSON.stringify(decision);
        assert.deepEqual(shown({ rdap: rdap('EXAMPLE.TEST.'), whois: whois('example.test') }, decision), [RDAP, RDAP], label);
        assert.deepEqual(shown({ rdap: rdap('example.test', { entitiesTruncated: true, truncatedEntityRoles: ['technical'] }) }, decision), [RDAP, RDAP], label);
        for (const name of ['other.test', undefined]) {
          assert.deepEqual(shown({ rdap: rdap(name), whois: whois('example.test') }, decision), [WHOIS, WHOIS], `${name} ${label}`);
        }
        assert.deepEqual(shown({ rdap: rdap('other.test') }, decision), [null, null], label);
        // Where nothing names the domain, the value stays visible but not as a complete one.
        for (const directory of [undefined, whois('other.test'), whois(undefined)]) {
          assert.deepEqual(shown({ rdap: rdap(undefined), ...(directory ? { whois: directory } : {}) }, decision),
            [`${RDAP} · incomplete field`, `${RDAP} · incomplete field`], `${directory?.domainName} ${label}`);
        }
        assert.deepEqual(shown({ rdap: rdap('other.test'), whois: whois('third.test') }, decision), [null, null], label);
        for (const [gap, source] of [...rdapGaps.map(gap => [gap, {}] as const), [{}, { complete: false }], [{}, { truncated: true }]] as const) {
          const limited = `${RDAP} · incomplete field`;
          assert.deepEqual(shown({ rdap: rdap('example.test', gap), whois: whois('example.test') }, decision, { rdap: source }), [limited, limited], `${JSON.stringify([gap, source])} ${label}`);
        }
      }
      for (const decision of [{}, decided('whois', 'WHOIS Registrar'), decided(undefined, 'WHOIS Registrar')]) {
        assert.deepEqual(shown({ whois: whois('example.test') }, decision), [WHOIS, WHOIS]);
        assert.deepEqual(shown({ whois: whois(undefined) }, decision), [`${WHOIS} · incomplete field`, `${WHOIS} · incomplete field`]);
      }
      // An older decision whose publication was not retained keeps its value and source.
      assert.deepEqual(shown({ rdap: {} }, decided('rdap', 'RDAP Registrar')), [RDAP, RDAP]);
      // A WHOIS decision for another domain gives way to RDAP that names this one.
      assert.deepEqual(shown({ rdap: rdap('example.test'), whois: whois('other.test') }, decided('whois', 'WHOIS Registrar')), [RDAP, RDAP]);
      // A decision that came from neither publication keeps its own value and source.
      for (const name of ['other.test', undefined]) {
        assert.equal(shown({ rdap: rdap(name) }, { registrar: { name: 'Decision Registrar' }, source: 'dns' })[0],
          'Decision Registrar · Authoritative DNS delegation · complete');
      }
    });

    test('headline dates from a publication that names no domain are not shown as complete', () => {
      for (const id of ['rdap', 'whois'] as const) {
        const coverage = (name: string | undefined, decision: JsonObject) => analyse({ [id]: published(id, name) }, decision).lookupSummary.facts
          .filter(fact => ['Created', 'Expires'].includes(fact.label)).map(fact => [fact.value === '—', /incomplete field/u.test(fact.provenance.completeness)]);
        for (const decision of [{}, repeated(id)]) {
          assert.deepEqual(coverage('example.test', decision), [[false, false], [false, false]], id);
          assert.deepEqual(coverage(undefined, decision), [[false, true], [false, true]], id);
        }
      }
    });

    test('the DNS summary reads DNSSEC from the publication the decision names, and qualifies an incomplete one', () => {
      const shown = (id: Source, publication: JsonObject | null, diagnostic: JsonObject = {}, source: string = id) => analyse(
        publication ? { [id]: { dnssec: 'signed', ...publication } } : {}, { ...repeated(), source, dnssec: 'signed' }, { [id]: diagnostic },
      ).networkDisplay.dnsRows.find(row => row.label === 'DNSSEC')!.value;
      for (const id of ['rdap', 'whois'] as const) {
        assert.equal(shown(id, published(id, 'EXAMPLE.TEST.')), 'signed', id);
        // The decision says signed; the publication is what counts.
        assert.equal(shown(id, published(id, 'example.test', 'Registrar', { dnssec: 'unsigned' })), 'unsigned', id);
        assert.equal(shown(id, published(id, 'example.test', 'Registrar', { nameserversTruncated: true })), 'signed', id);
        for (const publication of [published(id, 'other.test'), published(id, undefined), published(id, 'example.test', 'Registrar', { dnssec: null }), null]) {
          assert.doesNotMatch(shown(id, publication), /signed/iu, `${id} ${JSON.stringify(publication)}`);
        }
        for (const [gap, diagnostic] of [[{ dnssecTruncated: true }, {}], [{ serverTruncated: true }, {}], [{}, { complete: false }], [{}, { truncated: true }], [{}, { status: 'partial' }]]) {
          assert.match(shown(id, published(id, 'example.test', 'Registrar', gap), diagnostic), /^signed .*incomplete/u, `${id} ${JSON.stringify([gap, diagnostic])}`);
        }
        // A decision from neither publication keeps its own value.
        assert.equal(shown(id, published(id, 'other.test'), {}, 'dns'), 'signed', id);
      }
    });

    test('an omission that affects the registrar withholds it, and an unrelated omission does not', () => {
      const unrelated = { rdap: [{ entitiesTruncated: true, truncatedEntityRoles: ['technical'] }, { nameserversTruncated: true }, { eventsTruncated: true }],
        whois: [{ fieldsTruncated: ['registrarUrl'] }, { fieldsTruncated: ['nameservers', 'statuses'] }] };
      for (const [id, gaps] of [['rdap', rdapGaps], ['whois', whoisGaps]] as const) {
        for (const decision of [{}, repeated(id), repeated()]) {
          for (const gap of gaps) {
            const limited = snapshot({ [id]: published(id, 'example.test', 'Published Registrar', gap) }, decision);
            assert.equal(limited.registrar, null, `${id} ${JSON.stringify(gap)} ${decision.source}`);
            assert.equal(limited.createdDate, 'serverTruncated' in gap ? null : dates.createdDate);
            assert.equal(limited.privacyProtected, decision.privacyProtected ?? null);
          }
          for (const gap of unrelated[id]) {
            assert.equal(snapshot({ [id]: published(id, 'example.test', 'Published Registrar', gap) }, decision).registrar, 'Published Registrar', `${id} ${JSON.stringify(gap)}`);
          }
        }
      }
      // WHOIS does not stand in for the limited registrar, but still supplies the dates RDAP cannot.
      for (const decision of [{}, repeated('rdap')]) {
        const both = snapshot({ rdap: published('rdap', 'example.test', 'Published Registrar', { serverTruncated: true }), whois: published('whois', 'example.test', 'WHOIS Registrar') }, decision);
        assert.deepEqual([both.registrar, both.createdDate], [null, dates.createdDate]);
      }
    });

    test('a registrar from an incomplete or failed source is withheld, including where the decision repeats it', () => {
      for (const id of ['rdap', 'whois'] as const) {
        for (const gap of sourceGaps) {
          for (const decision of [{}, repeated(id), repeated()]) {
            const limited = snapshot({ [id]: published(id, 'example.test', 'Published Registrar', { nameservers: ['ns.example.test'] }) }, decision, { [id]: gap });
            assert.deepEqual([limited.registrar, limited.nameservers], [null, []], `${id} ${JSON.stringify(gap)} ${decision.source}`);
          }
          assert.equal(snapshot({ [id]: published(id, 'example.test') }, { registrar: { name: 'Independent Registrar' } }, { [id]: gap }).registrar, 'Independent Registrar');
        }
      }
      // Matching WHOIS stands in for RDAP that failed, but not for RDAP that answered in part.
      const whois = published('whois', 'example.test', 'WHOIS Registrar', { nameservers: ['ns.whois.example'] });
      for (const gap of sourceGaps) {
        for (const decision of [{}, repeated('rdap'), repeated()]) {
          const both = snapshot({ rdap: published('rdap', 'example.test', 'Published Registrar', { nameservers: ['ns.rdap.example'] }), whois }, decision, { rdap: gap });
          assert.deepEqual([both.registrar, both.nameservers], gap.status === 'error' ? ['WHOIS Registrar', ['ns.whois.example']] : [null, []], `${JSON.stringify(gap)} ${decision.source}`);
        }
      }
      assert.equal(snapshot({ rdap: {} }, repeated('rdap'), { rdap: { status: 'error' } }).registrar, null);
    });

    test('refreshing a Case keeps the complete registrar as context without inferring publisher continuity', () => {
      const LATER = '2026-07-02T00:00:00.000Z', LAST = '2026-07-03T00:00:00.000Z';
      const changes = (before: Parameters<typeof compareCaseEvidence>[0], after: Parameters<typeof compareCaseEvidence>[1]) =>
        compareCaseEvidence(before, after).filter(change => change.field === 'registrar');
      for (const [id, gaps] of [['rdap', rdapGaps], ['whois', whoisGaps]] as const) {
        for (const [gap, diagnostic] of [...gaps.map(gap => [gap, {}] as const), ...sourceGaps.map(diagnostic => [{}, diagnostic] as const)]) {
          for (const repeats of [false, true]) {
            const capture = (registrar: string, extra: JsonObject, observedAt: string, source: JsonObject = {}) => snapshot({ [id]: published(id, 'example.test', registrar, extra) },
              repeats ? { ...repeated(id), registrar: { name: registrar } } : {}, { [id]: source }, observedAt);
            const opened = openOrCreateCase([], { domain: 'example.test', source: 'lookup', evidence: capture('Published Registrar', {}, at) }, at);
            const limited = updateCase(opened.cases, opened.record.id, { evidence: capture('Changed Registrar', gap, LATER, diagnostic) }, LATER);
            assert.doesNotMatch(JSON.stringify(limited.record), /Changed Registrar/u);
            const [first, second] = limited.record.evidenceHistory;
            assert.deepEqual([first!.registrar, second!.registrar, changes(first!, second!)], ['Published Registrar', null, []]);
            assert.ok(caseEvidenceIncomparableReasons(first!, second!).includes('collection-quality'));
            const complete = updateCase(limited.cases, opened.record.id, { evidence: capture('Changed Registrar', {}, LAST) }, LAST);
            const last = complete.record.evidenceHistory[2]!;
            assert.equal(last.registrar, 'Changed Registrar');
            assert.deepEqual(changes(first!, last), []);
          }
        }
      }
    });

    test('Case nameservers come from the publication that names the domain, never from DNS', () => {
      const names = { rdap: ['ns.rdap.example'], whois: ['ns.whois.example'] };
      const nameservers = (rdapName: string | undefined, rdapExtra: JsonObject = {}, whoisExtra: JsonObject = {}, whoisName: string | undefined = 'example.test') => snapshot({
        rdap: published('rdap', rdapName, 'RDAP Registrar', { nameservers: names.rdap, ...rdapExtra }),
        whois: published('whois', whoisName, 'WHOIS Registrar', { nameservers: names.whois, ...whoisExtra }),
      }, { nameservers: ['ns.fallback.example'], dns: { source: 'dns', status: 'success', complete: true, observedAt: at, records: { ns: ['ns.fallback.example'] } } }).nameservers;
      for (const other of ['other.test', 'portal.example.test', undefined]) {
        assert.deepEqual(nameservers(other), names.whois, String(other));
        for (const gap of [{ fieldsTruncated: ['nameservers'] }, { chainStatus: 'partial' }, { nameservers: [] }]) {
          assert.deepEqual(nameservers(other, {}, gap), [], `${other} ${JSON.stringify(gap)}`);
        }
        assert.deepEqual(nameservers(other, {}, {}, 'third.test'), []);
      }
      assert.deepEqual(nameservers('EXAMPLE.TEST.'), names.rdap);
      assert.deepEqual(nameservers('example.test', { nameservers: [] }), names.whois);
      // An incomplete RDAP list for the domain is not replaced by another source's list.
      for (const gap of [{ nameserversTruncated: true }, { serverTruncated: true }, { nameservers: ['not a name'] }]) assert.deepEqual(nameservers('example.test', gap), []);
    });

    test('refreshing a saved Case with an unidentified publication records no value and no change', () => {
      const LATER = '2026-07-02T00:00:00.000Z';
      const opened = openOrCreateCase([], { domain: 'example.test', source: 'lookup', evidence: snapshot({ rdap: published('rdap', 'example.test') }, repeated('rdap')) }, at);
      for (const name of ['other.test', undefined]) {
        const evidence = snapshot({ rdap: published('rdap', name, 'Foreign Registrar') }, { ...repeated('rdap'), registrar: { name: 'Foreign Registrar' } }, {}, LATER);
        const { record } = updateCase(opened.cases, opened.record.id, { evidence }, LATER);
        assert.equal(record.evidenceHistory.length, 2);
        assert.doesNotMatch(JSON.stringify(record), /Foreign Registrar/u);
        const [before, after] = record.evidenceHistory;
        assert.deepEqual([before!.registrar, before!.createdDate, after!.registrar, after!.createdDate], ['Published Registrar', dates.createdDate, null, null]);
        assert.deepEqual(compareCaseEvidence(before!, after!).filter((change) => ['registrar', 'createdDate', 'expiryDate'].includes(change.field)), []);
        assert.ok(caseEvidenceIncomparableReasons(before!, after!).includes('collection-quality'));
      }
    });
  });

  test('an off-domain website destination leads back to HTTP without inventing a disagreement', () => {
    const result = response();
    Object.assign(result.availability!.http!, { finalUrl: 'https://checkout.example/offer' });
    const analysis = buildLookupRouteAnalysis({
      now: '2026-07-01T01:06:00.000Z', result, lookupView: createLookupViewModel(result),
      profile: null, task: 'general', completedLookupDepth: 'deep',
    });
    const action = analysis.lookupReviewActionModel.recommendedNextReviews.rankedItems.find(
      item => item.id === 'review-website-destination',
    );
    assert.ok(action);
    assert.equal(action.basis, 'decision_fact');
    assert.deepEqual(action.contributingFactIds, ['lookup-evidence:http']);
    assert.equal(action.href, '#evidence-http');
    assert.ok(!analysis.lookupDecisionSupport.entries.some(entry => entry.state === 'conflict' && entry.href === action.href));
  });

  test('Case handoff uses the capture time and only nameservers from a complete registry publication', () => {
    const result = response();
    const analyse = () => buildLookupRouteAnalysis({
      now: '2026-08-01T00:00:00.000Z', result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'deep',
    }).caseEvidence;
    Object.assign(result.availability, { nameservers: ['ns.fallback.example'] });
    assert.deepEqual(analyse().nameservers, []);
    Object.assign(result.rdap?.parsed ?? {}, { nameservers: ['ns.published.example'] });
    assert.deepEqual(analyse().nameservers, ['ns.published.example']);
    assert.equal(analyse().capturedAt, result.observedAt);
    Object.assign(result.rdap?.parsed ?? {}, { nameserversTruncated: true });
    assert.deepEqual(analyse().nameservers, []);
  });

  test('task and clock changes reuse the source and profile work but not the decision', () => {
    const result = response();
    const input = { result, lookupView: createLookupViewModel(result), completedLookupDepth: 'deep', profile: null } as const;
    const source = projectLookupSources(input);
    const context = projectLookupProfile(source, input);
    const first = projectLookupDecision(context, { task: 'general', now: '2026-07-01T02:00:00.000Z' });
    assert.equal(first.acquisitionDueDiligence, null);
    const changed = { task: 'acquisition', now: '2026-09-01T02:00:00.000Z', hasReviewedCaseRecipient: true } as const;
    const later = projectLookupDecision(context, changed);
    assert.deepEqual(later, buildLookupRouteAnalysis({ ...input, ...changed }));
    assert.ok(later.acquisitionDueDiligence);
    assert.strictEqual(first.lookupAssetGraph, later.lookupAssetGraph);
    assert.strictEqual(first.caseEvidence, later.caseEvidence);
    assert.strictEqual(first.evidenceCoverage, later.evidenceCoverage);
    assert.equal(first.lookupSourceRefreshPlan.stale, false);
    assert.equal(later.lookupSourceRefreshPlan.stale, true);
    const switched = projectLookupProfile(source, { profile: null, profileSourceState: 'loading' });
    assert.equal(projectLookupDecision(switched, changed).risk, null);
    assert.notStrictEqual(switched.analysis.lookupAssetGraph, first.lookupAssetGraph);
  });

  test('a slow review clock cannot make fresh evidence future-dated or rescue impossible observations', () => {
    const generatedAt = '2026-07-01T01:05:00.000Z';
    const analyse = (result: LookupHttpResponse, now: string) => buildLookupRouteAnalysis({
      now, result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'deep',
    });
    const current = response({ generatedAt });
    const plan = analyse(current, '2026-07-01T01:00:00.000Z').lookupSourceRefreshPlan;
    assert.equal(plan.ageDays, 0);
    assert.equal(plan.items.some(row => row.id === 'rdap'), false);
    assert.equal(analyse(current, '2026-07-02T01:05:00.000Z').lookupSourceRefreshPlan.ageDays, 1);
    for (const offset of [-300_000, 300_000]) {
      const receivedAtMs = Date.parse(generatedAt) + offset;
      const review = (elapsed: number) => buildLookupRouteAnalysis({
        now: new Date(receivedAtMs + elapsed).toISOString(), receivedAtMs,
        result: current, lookupView: createLookupViewModel(current), profile: null, task: 'general', completedLookupDepth: 'deep',
      });
      const fresh = review(0), older = review(86_400_000);
      assert.equal(fresh.lookupSourceRefreshPlan.ageDays, 0);
      assert.equal(fresh.lookupInvestigationBrief.generatedAt, generatedAt);
      assert.equal(older.lookupSourceRefreshPlan.ageDays, 1);
      assert.equal(older.lookupInvestigationBrief.generatedAt, '2026-07-02T01:05:00.000Z');
    }
    const invalid = response({ generatedAt, rdap: { ...current.rdap, fetchedAt: '2026-07-01T01:06:00.000Z' } });
    const later = analyse(invalid, '2026-07-01T02:00:00.000Z');
    assert.equal(later.lookupObservedAt, generatedAt);
    assert.equal(later.lookupSourceRefreshPlan.items.find(row => row.id === 'rdap')?.reason, 'limited');
  });

  test('registry comparisons and checkpoints use the response cutoff, not the first observation or review date', () => {
    const cutoff = '2026-07-01T01:05:00.000Z';
    for (const [fetchedAt, eligible] of [[cutoff, true], ['2026-07-01T01:05:00.001Z', false]] as const) {
      const result = response({ generatedAt: cutoff });
      const createdDate = '2024-01-01T00:00:00.000Z';
      Object.assign(result.whois.parsed!, { createdDate });
      Object.assign(result.rdap, {
        fetchedAt, registrarRdap: { status: 'success', fetchedAt: cutoff, parsed: { createdDate } },
      });
      Object.assign(result.diagnostics.rdap!, { fetchedAt });
      const analysis = buildLookupRouteAnalysis({
        result, lookupView: createLookupViewModel(result), now: '2026-07-03T00:00:00.000Z',
        profile: null, task: 'general', completedLookupDepth: 'deep',
      });
      assert.equal(analysis.comparison.fields.find(row => row.label === 'Created')?.status,
        eligible ? 'equivalent' : 'rdap_incomplete');
      assert.equal(analysis.registrarPublicationComparison.fields.find(row => row.label === 'Created')?.status,
        eligible ? 'equivalent' : 'registry_incomplete');
      const pin = analysis.checkpointFacts.find(row => row.field === 'registration.created');
      assert.equal(pin?.observedAt, eligible ? fetchedAt : null);
    }
  });

  test('equal lifecycle dates do not transfer the chosen source or its time to an ineligible publication', () => {
    const generatedAt = '2026-07-04T00:00:00.000Z';
    const fetchedAt = '2026-07-02T00:30:00.000Z', queriedAt = '2026-07-03T01:00:00.000Z';
    const dates = {
      createdDateIso: '2024-01-01T00:00:00.000Z', updatedDateIso: '2025-01-01T00:00:00.000Z',
      expiryDateIso: '2027-01-01T00:00:00.000Z',
    };
    for (const clipped of [true, false]) {
      const result = response({
        generatedAt,
        rdap: { fetchedAt, parsed: { domain: 'example.test', lifecycle: dates, eventsTruncated: clipped } },
        whois: { parsed: { domainName: 'example.test', ...dates }, chain: [] },
        diagnostics: { rdap: { status: clipped ? 'partial' : 'success', fetchedAt }, whois: { status: 'complete', queriedAt } },
      });
      const { lookupSummary } = buildLookupRouteAnalysis({
        result, lookupView: createLookupViewModel(result), now: generatedAt, profile: null,
        task: 'general', completedLookupDepth: 'deep',
      });
      for (const label of ['Created', 'Expires', 'Updated']) {
        const fact = lookupSummary.facts.find(row => row.label === label)!;
        assert.match(fact.value, /202[457]/u);
        assert.deepEqual(fact.provenance.sources, [clipped ? 'WHOIS' : 'Registry RDAP']);
        assert.equal(fact.provenance.observedAt, clipped ? '03 July 2026, 01:00:00 UTC' : '02 July 2026, 00:30:00 UTC');
        assert.equal(fact.provenance.completeness, clipped ? 'complete' : 'success');
      }
    }
  });

  test('the inspector dates each publication, not its discovery hop, the last reply or an unrelated source', () => {
    const generatedAt = '2026-07-01T01:05:00.000Z';
    const authority = 'whois.registry.example';
    const discovery = '2026-07-01T01:01:00.000Z';
    const queriedAt = '2026-07-01T01:01:02.000Z';
    const result = response({
      generatedAt,
      whois: {
        parsed: { domainName: 'example.test', authoritativeHop: authority, registrar: 'Example Registrar' },
        chain: [{ server: 'whois.directory.example', queriedAt: discovery }, { server: authority, queriedAt }],
      },
    });
    Object.assign(result.availability, { source: 'whois', registrar: 'Example Registrar' });
    const summary = () => buildLookupRouteAnalysis({
      result, lookupView: createLookupViewModel(result), now: generatedAt, profile: null,
      task: 'general', completedLookupDepth: 'deep',
    }).lookupSummary;
    const reviewed = summary();
    for (const label of ['Registration', 'Registrar']) {
      const provenance = reviewed.facts.find(fact => fact.label === label)!.provenance;
      assert.deepEqual(provenance.sources, ['WHOIS']);
      assert.equal(provenance.observedAt, '01 July 2026, 01:01:02 UTC');
    }
    const whois = reviewed.diagnostics.find(item => item.source === 'whois')!;
    assert.equal(whois.observedAt, '01 July 2026, 01:01:02 UTC');
    assert.doesNotMatch(whois.detail, /01:01:00/u);
    assert.equal(reviewed.facts.find(fact => fact.label === 'Website')!.provenance.observedAt, '01 July 2026, 01:04:00 UTC');
    Object.assign(result.availability.http!, { observedAt: '2026-07-01T01:05:00.001Z' });
    assert.equal(summary().facts.find(fact => fact.label === 'Website')!.provenance.observedAt, '—');
  });

  test('a reporting route is dated by the publication identifying the registrar, not later website evidence', () => {
    const entry = REGISTRAR_REPORTING_ROUTE_CATALOGUE[0]!;
    const ianaId = String(entry.ianaIds[0]);
    const result = response({ registrarStanding: { ianaId } });
    const review = () => buildLookupRouteAnalysis({
      now: new Date(Date.parse(entry.reviewAfter + 'T00:00:00Z') - 1).toISOString(),
      result, lookupView: createLookupViewModel(result), profile: null, task: 'general', completedLookupDepth: 'deep',
    }).abuseRecipientResolution.recipients.find(item => item.kind === 'registrar')?.observedAt;
    assert.equal(review(), undefined, 'no publication identifies the registrar for this domain');
    Object.assign(result.whois.parsed!, { registrarIanaId: ianaId });
    assert.equal(review(), '2026-07-01T01:01:00.000Z');
    Object.assign(result.rdap.parsed!, { registrarIanaId: ianaId });
    assert.equal(review(), '2026-07-01T01:02:00.000Z');
    // The registry lists the same address as its own, beside its registrar's copy, so guidance does not settle the recipient.
    const listed = ['publisher', 'registrar'].map(abuseContactOf => ({ abuseContactOf, email: entry.contact }));
    Object.assign(result.rdap.parsed!, { abuse: listed[0], entitiesByRole: { abuse: listed } });
    assert.equal(review(), undefined);
    Object.assign(result.rdap.parsed!, { abuse: listed[1], entitiesByRole: { abuse: listed.slice(1) } });
    assert.equal(review(), '2026-07-01T01:02:00.000Z');
    Object.assign(result.diagnostics.rdap!, { status: 'partial', fetchedAt: null });
    assert.equal(review(), '2026-07-01T01:01:00.000Z');
    Object.assign(result.whois.parsed!, { domainName: 'another.test' });
    assert.equal(review(), undefined, 'an incomplete publication without a time supports no route');
  });

  test('a registration reporting route expires on the Lookup review clock, even with device skew', () => {
    const entry = REGISTRAR_REPORTING_ROUTE_CATALOGUE[0]!;
    const deadline = Date.parse(entry.reviewAfter + 'T00:00:00Z');
    for (const offset of [-60_000, 60_000]) {
      const receivedAtMs = deadline + offset;
      const result = response({ generatedAt: new Date(deadline - 1).toISOString(),
        registrarStanding: { ianaId: String(entry.ianaIds[0]) } });
      Object.assign(result.rdap.parsed!, { registrarIanaId: String(entry.ianaIds[0]) });
      const review = (elapsed: number) => buildLookupRouteAnalysis({
        now: new Date(receivedAtMs + elapsed).toISOString(), receivedAtMs, result,
        lookupView: createLookupViewModel(result), profile: null, task: 'general', completedLookupDepth: 'deep',
      }).abuseRecipientResolution.recipients;
      assert.ok(review(0).some(item => item.kind === 'registrar'));
      assert.ok(!review(1).some(item => item.kind === 'registrar'));
    }
  });

  test('freshness is evaluated against the supplied review clock', () => {
    const result = response();
    const analyse = (now: string) => buildLookupRouteAnalysis({
      now, result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'deep',
    });
    const fresh = analyse('2026-07-01T02:00:00.000Z');
    const later = analyse('2026-09-01T02:00:00.000Z');
    assert.equal(fresh.lookupSourceRefreshPlan.stale, false);
    assert.equal(later.lookupSourceRefreshPlan.stale, true);
    assert.deepEqual(fresh.caseEvidence, later.caseEvidence);
    assert.equal(fresh.lookupObservedAt, later.lookupObservedAt);
  });
  test('keeps the network evidence family available without other web collectors', () => {
    const base = response({ availability: {} });
    const analyse = (result: LookupHttpResponse) => buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'deep',
    });
    assert.equal(analyse(base).hasWebEvidence, false);
    for (const status of ['success', 'partial', 'unsupported', 'not_found'] as const) {
      const analysis = analyse({
        ...base,
        networkContext: { contextVersion: 1, source: 'ip_rdap', status },
      });
      assert.equal(analysis.hasWebEvidence, true);
      const entry = analysis.evidenceCoverage.entries.find((item) => item.id === 'network-context');
      assert.ok(entry);
      assert.equal(entry.manualReviewSuggested, status === 'partial');
    }
  });

  test('builds the route evidence model from one normalized response view', () => {
    const result = response();
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView: createLookupViewModel(result),
      profile: null,
      task: 'general',
      completedLookupDepth: 'fast',
    });

    assert.equal(analysis.caseDomain, 'example.test');
    assert.equal(analysis.caseEvidence.inputHostname, 'portal.example.test');
    assert.equal(analysis.lookupEvidenceDepth, 'fast');
    assert.equal(analysis.lookupObservedAt, '2026-07-01T01:05:00.000Z');
    assert.equal(analysis.comparison.counts.conflict, 0);
    assert.equal(analysis.evidenceTopologyTarget.label, 'example.test');
    assert.equal(analysis.evidenceTopologyTarget.detail, 'domain · fast lookup');
    assert.equal(analysis.caseEvidence.availability, 'registered');
    assert.equal(analysis.risk?.modelVersion, RISK_MODEL_VERSION);
    assert.equal(analysis.opportunity?.modelVersion, 2);
    assert.equal(analysis.risk?.evidenceQuality.scanDepth, 'fast');
    assert.equal(analysis.risk?.evidenceQuality.state, 'partial');
    assert.equal(analysis.caseEvidence.opportunityModelVersion, 2);
    assert.ok(analysis.evidenceCoverage.entries.length > 0);
    assert.ok(analysis.lookupDecisionFacts.length > 0);
    assert.equal(analysis.lookupDecisionFacts[0]?.version, 1);
    assert.equal(
      analysis.lookupDecisionFacts.find((fact) => fact.id === 'lookup-evidence:rdap')?.evidenceState,
      'observed',
    );
    assert.equal(Object.isFrozen(analysis.lookupDecisionFacts), true);
    assert.equal(analysis.lookupDecisionSupport.version, 1);
    assert.equal(analysis.lookupReviewActionModel.version, 1);
    assert.equal(
      analysis.lookupReviewActionModel.recommendedNextReviews.total,
      analysis.lookupDecisionSupport.actions.length,
    );
    assert.equal(
      analysis.lookupReviewActionModel.recommendedNextReviews.total,
      analysis.lookupReviewActionModel.recommendedNextReviews.displayedCount
        + analysis.lookupReviewActionModel.recommendedNextReviews.omittedCount,
    );
    assert.equal(analysis.lookupClaimReadiness.version, 2);
    assert.equal(analysis.lookupInvestigationBrief.schemaVersion, LOOKUP_INVESTIGATION_BRIEF_VERSION);
    assert.equal(
      analysis.lookupInvestigationBrief.decisionFacts.total,
      analysis.lookupDecisionFacts.length,
    );
    assert.equal(
      analysis.lookupInvestigationBrief.decisionFacts.total,
      analysis.lookupInvestigationBrief.decisionFacts.displayed
        + analysis.lookupInvestigationBrief.decisionFacts.omitted,
    );
    assert.equal(Object.hasOwn(analysis.lookupInvestigationBrief, 'verifiedFacts'), false);
  });

  test('retains complete registration values when long comparison summaries enter the review model', () => {
    const nameservers = (prefix: string) => Array.from({ length: 8 }, (_, index) => (
      `${prefix}-${index}.${'n'.repeat(50)}.example.test`
    ));
    const rdapNameservers = nameservers('rdap');
    const whoisNameservers = nameservers('whois');
    const result = response({
      rdap: { parsed: { domain: 'EXAMPLE.TEST', nameservers: rdapNameservers } },
      whois: { parsed: { domainName: 'EXAMPLE.TEST', nameservers: whoisNameservers, contactsByRole: {} }, chain: [] },
    });
    const before = structuredClone(result);
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result, lookupView: createLookupViewModel(result), profile: null,
      task: 'general', completedLookupDepth: 'fast',
    });
    const comparison = analysis.comparison.fields.find((field) => field.label === 'Name servers');
    assert.ok(comparison);
    assert.equal(comparison.status, 'conflict');
    for (const name of rdapNameservers) assert.ok(comparison.rdapDisplay.includes(name));
    for (const name of whoisNameservers) assert.ok(comparison.whoisDisplay.includes(name));
    const entry = analysis.lookupDecisionSupport.entries.find((item) => item.id === 'registry-whois-name-servers');
    assert.ok(entry);
    assert.ok(entry.detail.length <= 320);
    assert.match(entry.detail, /… compared with .*…$/u);
    assert.equal(entry.href, '#registry');
    assert.ok(analysis.lookupReviewActionModel.recommendedNextReviews.rankedItems.some((action) => (
      action.contributingFactIds.includes('lookup-decision:registry-whois-name-servers')
    )));
    assert.ok(analysis.lookupDecisionFacts.some((fact) => fact.id === 'lookup-decision:registry-whois-name-servers'));
    assert.equal(analysis.caseEvidence.availability, 'registered');
    assert.deepEqual(result, before);
  });

  test('keeps registrar standing outside Risk and Opportunity scoring', () => {
    const baseline = response();
    const withStanding = response({
      registrarStanding: buildRegistrarStanding({
        registrarIanaId: '900003',
        now: new Date('2026-09-03T12:00:00.000Z'),
      }) as unknown as NonNullable<LookupHttpResponse['registrarStanding']>,
    });
    const analyse = (result: LookupHttpResponse) => buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView: createLookupViewModel(result),
      profile: null,
      task: 'general',
      completedLookupDepth: 'deep',
    });
    const baselineAnalysis = analyse(baseline);
    const standingAnalysis = analyse(withStanding);
    assert.deepEqual(standingAnalysis.risk, baselineAnalysis.risk);
    assert.deepEqual(standingAnalysis.opportunity, baselineAnalysis.opportunity);
    assert.ok(standingAnalysis.lookupSummary.signals.some((signal) => (
      signal.label === 'Official termination notice found'
      && signal.tone === 'warn'
      && signal.detail?.includes('does not classify this domain')
    )));
  });

  test('does not invent submitted-hostname context when the response omits it', () => {
    const { inputHostname: _inputHostname, ...withoutInputHostname } = response();
    const result = withoutInputHostname as LookupHttpResponse;
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView: createLookupViewModel(result),
      profile: null,
      task: 'general',
      completedLookupDepth: 'fast',
    });
    assert.equal(analysis.caseDomain, 'example.test');
    assert.equal(analysis.caseEvidence.inputHostname, null);
  });

  test('keeps non-domain registry comparisons neutral and bounded', () => {
    const result = response({
      query: '192.0.2.10',
      type: 'ipv4',
      availability: { applicable: false, state: 'unknown' },
    });
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView: createLookupViewModel(result),
      profile: null,
      task: 'incident',
      completedLookupDepth: 'deep',
    });

    assert.deepEqual(analysis.comparison.fields, []);
    assert.deepEqual(analysis.registrarPublicationComparison.fields, []);
    assert.equal(analysis.lookupEvidenceDepth, 'deep');
    assert.equal(analysis.checkpointFacts.length, 0);
  });

  test('does not promote failed or unsupported TLS source envelopes to an observed endpoint', () => {
    for (const status of ['error', 'unsupported']) {
      const result = response({
        availability: {
          applicable: true,
          domain: 'example.test',
          state: 'registered',
          confidence: 'high',
          dns: { source: 'dns', status: 'error', complete: false },
          http: { source: 'http', status: 'error', complete: false, response: {} },
          tls: { source: 'tls', status, complete: false, certificate: null },
          pageIdentity: { source: 'html', status: 'skipped', complete: false },
        },
      });
      const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
        result,
        lookupView: createLookupViewModel(result),
        profile: null,
        task: 'general',
        completedLookupDepth: 'deep',
      });
      assert.equal(analysis.activationContext.web.state, 'inconclusive');
      assert.equal(analysis.activationContext.web.label, 'Web state inconclusive');
    }
  });

  test('keeps profile-derived evidence inconclusive when browser-local profile context is unavailable', () => {
    const result = response();
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView: createLookupViewModel(result),
      profile: null,
      profileSourceState: 'unavailable',
      task: 'brand',
      completedLookupDepth: 'deep',
    });

    assert.equal(analysis.profileSourceState, 'unavailable');
    assert.match(analysis.profileContextLimitation ?? '', /trust, allowlist, resemblance, and official-reference conclusions remain inconclusive/u);
    assert.equal(analysis.caseEvidence.hasActiveBrandProfile, null);
    assert.equal(analysis.caseEvidence.idnReferenceMatch, null);
    assert.equal(analysis.caseEvidence.pageBaselineMatch, null);
    assert.equal(analysis.caseEvidence.profileContextState, 'unavailable');
    assert.match(analysis.caseEvidence.profileContextLimitation ?? '', /remain inconclusive/u);
    assert.equal(analysis.risk, null);
    assert.equal(analysis.riskSensitivity, null);
    assert.equal(analysis.caseEvidence.riskModelVersion, null);
    assert.equal(analysis.caseEvidence.riskScore, null);
    assert.deepEqual(analysis.caseEvidence.riskFactors, []);
    assert.deepEqual(analysis.profileSignals, {
      trusted: null,
      faviconMatch: null,
      faviconNearMatch: null,
      reusesOfficialAssets: null,
    });
  });

  test('selects the newest valid observation timestamp', () => {
    assert.equal(
      latestLookupTimestamp(
        'not-a-date',
        ['2026-01-01T00:00:00.000Z', null],
        '2026-02-01T00:00:00.000Z',
      ),
      '2026-02-01T00:00:00.000Z',
    );
    assert.equal(latestLookupTimestamp(undefined, 'invalid'), null);
  });

  test('uses the provider observation envelope for external-intelligence freshness', () => {
    const result = response({
      observedAt: '2026-07-01T01:00:00.000Z',
      threatIntelligence: {
        version: THREAT_INTELLIGENCE_ENVELOPE_VERSION,
        providers: [{
          schema: THREAT_INTELLIGENCE_SCHEMA,
          version: THREAT_INTELLIGENCE_CONTRACT_VERSION,
          provider: { id: 'urlscan_search', label: 'Archived provider' },
          target: { type: 'domain', value: 'example.test', exposure: 'registrable_domain' },
          state: 'not_found',
          findings: [],
          observation: { observedAt: '2026-07-01T01:06:00.000Z', limitations: [] },
        }],
      },
    });
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView: createLookupViewModel(result),
      profile: null,
      task: 'general',
      completedLookupDepth: 'deep',
    });

    assert.equal(analysis.lookupObservedAt, '2026-07-01T01:06:00.000Z');
    assert.equal(analysis.evidenceObservedAtById['external-urlscan_search'], '2026-07-01T01:06:00.000Z');
  });

  test('excludes unbound or unsupported provider records from evidence and Risk', () => {
    const baseProvider = {
      schema: THREAT_INTELLIGENCE_SCHEMA,
      version: THREAT_INTELLIGENCE_CONTRACT_VERSION,
      provider: { id: 'urlscan_search', label: 'Archived provider' },
      target: { type: 'domain', value: 'other.example', exposure: 'registrable_domain' },
      state: 'success',
      findings: [{ category: 'phishing', lastObservedAt: '2026-07-01T01:05:00.000Z' }],
      observation: { observedAt: '2026-07-01T01:06:00.000Z', limitations: [] },
    };
    const { target: _target, ...providerWithoutTarget } = baseProvider;
    const result = response({
      threatIntelligence: {
        version: THREAT_INTELLIGENCE_ENVELOPE_VERSION + 1,
        providers: [
          baseProvider,
          { ...providerWithoutTarget, provider: { id: 'urlhaus_host' } },
        ],
      },
    });
    const lookupView = createLookupViewModel(result);
    const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
      result,
      lookupView,
      profile: null,
      task: 'general',
      completedLookupDepth: 'deep',
    });

    assert.deepEqual(lookupView.threatIntelligence, {});
    assert.deepEqual(lookupView.threatIntelligenceProviders, []);
    assert.equal(analysis.externalRiskContext.eligibleProviderCount, 0);
    assert.equal(analysis.risk?.factors.some((factor) => factor.family === 'external-intelligence'), false);
    assert.equal(analysis.lookupObservedAt, '2026-07-01T01:05:00.000Z');
    assert.equal(analysis.evidenceObservedAtById['external-urlscan_search'], undefined);
    assert.equal(analysis.evidenceObservedAtById['external-withheld'], null);
    assert.equal(lookupView.threatIntelligenceWithheld[0]?.count, 2);
    const withheld = analysis.evidenceCoverage.entries.find((entry) => entry.id === 'external-withheld');
    assert.equal(withheld?.state, 'unsupported');
    assert.match(withheld?.limitations.join(' ') ?? '', /not evidence of no findings/u);
  });

  test('requires an explicit observed source state before presenting task actions', () => {
    const taskActionIds = new Set([
      'review-acquisition-dependencies',
      'review-owned-posture',
      'review-page-identity',
    ]);
    for (const status of [undefined, '', 'pending', 123]) {
      const sourceStatus = status === undefined ? {} : { status };
      const result = response({
        availability: {
          applicable: true,
          domain: 'example.test',
          state: 'registered',
          confidence: 'high',
          deepScanComplete: true,
          dns: { source: 'dns', ...sourceStatus },
          http: { source: 'http', ...sourceStatus },
          tls: { source: 'tls', ...sourceStatus },
          pageIdentity: { source: 'html', ...sourceStatus },
          credentialSurfaceProfile: { source: 'html', ...sourceStatus },
          securityPosture: { source: 'derived', ...sourceStatus },
        },
      });
      for (const task of ['acquisition', 'brand', 'owned'] as const) {
        const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
          result,
          lookupView: createLookupViewModel(result),
          profile: null,
          task,
          completedLookupDepth: 'deep',
        });
        assert.equal(
          analysis.lookupDecisionSupport.actions.some((action) => taskActionIds.has(action.id)),
          false,
          `${task} ${String(status)}`,
        );
      }
    }

    for (const status of ['success', 'partial']) {
      const result = response({
        availability: {
          applicable: true,
          domain: 'example.test',
          state: 'registered',
          confidence: 'high',
          deepScanComplete: true,
          dns: { source: 'dns', status },
          pageIdentity: { source: 'html', status },
          securityPosture: { source: 'derived', status },
        },
      });
      for (const [task, expectedAction] of [
        ['acquisition', 'review-acquisition-dependencies'],
        ['brand', 'review-page-identity'],
        ['owned', 'review-owned-posture'],
      ] as const) {
        const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
          result,
          lookupView: createLookupViewModel(result),
          profile: null,
          task,
          completedLookupDepth: 'deep',
        });
        assert.ok(analysis.lookupDecisionSupport.actions.some((action) => action.id === expectedAction));
      }
    }
  });

  test('uses the completed request depth for generic targets without inferring from availability', () => {
    for (const type of ['ipv4', 'asn'] as const) {
      const query = type === 'ipv4' ? '192.0.2.10' : 'AS64497';
      const {
        registrableDomain: _registrableDomain,
        inputHostname: _inputHostname,
        isSubdomain: _isSubdomain,
        ...base
      } = response();
      const result: LookupHttpResponse = {
        ...base,
        query,
        type,
        availability: { applicable: false, state: 'unknown' },
      };
      for (const completedLookupDepth of ['fast', 'deep'] as const) {
        const analysis = buildLookupRouteAnalysis({ now: '2026-07-02T00:00:00.000Z',
          result,
          lookupView: createLookupViewModel(result),
          profile: null,
          task: 'general',
          completedLookupDepth,
        });
        assert.equal(analysis.lookupEvidenceDepth, completedLookupDepth, `${type} ${completedLookupDepth}`);
        assert.equal(analysis.evidenceTopologyTarget.detail, `${type} · ${completedLookupDepth} lookup`);
      }
    }
  });
});
