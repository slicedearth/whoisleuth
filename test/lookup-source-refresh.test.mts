import test from 'node:test';
import assert from 'node:assert/strict';

import { buildEvidenceCoverageLedger } from '../frontend/src/lib/analysis/evidence-coverage-ledger.ts';
import {
  buildLookupSourceRefreshPlan,
  buildLookupFreshnessPolicy,
  mergeLookupSourceRefreshLedger,
  requestLookupSourceRefresh,
  sourceRefreshObservationTimes,
  MAX_LOOKUP_SOURCE_REFRESH_HISTORY,
  type LookupSourceRefreshId,
  type LookupSourceRefreshPlanItem,
  type LookupSourceRefreshLedger,
} from '../frontend/src/lib/analysis/lookup-source-refresh.ts';
import { originalSourceRefreshFacts } from '../frontend/src/lib/analysis/lookup-source-observation.ts';
import { checkpointPinInputs, compareCheckpointFacts } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import type { LookupHttpResponse } from '../lib/lookup-response-contract.mts';

const NOW = '2026-07-30T00:00:00.000Z';

test('offers only limited source families for a current Lookup envelope', () => {
  const ledger = buildEvidenceCoverageLedger([
    { id: 'rdap', label: 'RDAP', category: 'registry', status: 'complete' },
    { id: 'whois', label: 'WHOIS', category: 'registry', status: 'partial' },
    { id: 'dns', label: 'DNS', category: 'network', status: 'complete' },
  ]);
  const plan = buildLookupSourceRefreshPlan(ledger, '2026-07-29T00:00:00.000Z', NOW, {
    observedAtByEvidence: { rdap: NOW, whois: NOW, dns: NOW },
  });
  assert.equal(plan.stale, false);
  assert.deepEqual(plan.items.map((item) => item.id), ['whois']);
  assert.equal(plan.items[0]?.reason, 'limited');
});

test('offers stale source observations independently of the envelope time', () => {
  const ledger = buildEvidenceCoverageLedger([
    { id: 'rdap', label: 'RDAP', category: 'registry', status: 'complete' },
    { id: 'whois', label: 'WHOIS', category: 'registry', status: 'complete' },
    { id: 'http', label: 'HTTP', category: 'web', status: 'complete' },
  ]);
  const plan = buildLookupSourceRefreshPlan(ledger, NOW, NOW, {
    task: 'general',
    observedAtByEvidence: {
      rdap: '2026-06-20T00:00:00.000Z',
      whois: '2026-06-20T00:00:00.000Z',
      http: '2026-06-20T00:00:00.000Z',
    },
  });
  assert.equal(plan.stale, true);
  assert.equal(plan.ageDays, 0);
  assert.ok(plan.items.every((item) => item.ageDays === 40 && item.supersedesObservedAt === '2026-06-20T00:00:00.000Z'));
  assert.deepEqual(plan.items.map((item) => item.id), ['rdap', 'whois', 'availability']);
  assert.ok(plan.items.every((item) => item.reason === 'stale'));
});

test('uses bounded task-specific and analyst-defined freshness thresholds', () => {
  assert.deepEqual(buildLookupFreshnessPolicy('incident').thresholdsDays, { registration: 14, network: 1, web: 1 });
  const custom = buildLookupFreshnessPolicy('incident', {
    id: 'analyst-custom',
    thresholdsDays: { registration: 0, network: 400, web: 5.4 },
  });
  assert.deepEqual(custom.thresholdsDays, { registration: 1, network: 365, web: 5 });

  const ledger = buildEvidenceCoverageLedger([
    { id: 'rdap', label: 'RDAP', category: 'registry', status: 'complete' },
    { id: 'http', label: 'HTTP', category: 'web', status: 'complete' },
  ]);
  const plan = buildLookupSourceRefreshPlan(ledger, '2026-07-29T00:00:00.000Z', NOW, {
    task: 'incident',
    observedAtByEvidence: { rdap: '2026-07-29T00:00:00.000Z', http: '2026-07-29T00:00:00.000Z' },
  });
  assert.deepEqual(plan.items.map((item) => item.id), ['availability']);
  assert.equal(plan.items[0]?.staleAfterDays, 1);
  assert.equal(plan.freshnessPolicy.version, 1);
});

const EARLIER = '2026-07-29T00:00:00.000Z';
function original(): LookupHttpResponse {
  return {
    query: 'portal.example.test', type: 'domain', inputHostname: 'portal.example.test', registrableDomain: 'example.test',
    rdap: { fetchedAt: EARLIER, upstreamStatus: 200, parsed: { domain: 'example.test', registrar: { name: 'Earlier registrar' }, nameservers: ['ns1.example.test'] } },
    whois: { parsed: { registrar: 'Earlier WHOIS registrar', domainName: 'example.test' } },
    availability: { applicable: true, domain: 'example.test', observationHostname: 'portal.example.test' },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete', queriedAt: EARLIER } },
  };
}
function plan(id: LookupSourceRefreshId): LookupSourceRefreshPlanItem {
  return { id, label: id, endpoint: `/api/${id}`, evidenceIds: [id], reason: 'limited',
    requestDisclosure: 'One bounded operation.', supersedesObservedAt: EARLIER };
}
function rdap() {
  return { query: 'example.test', type: 'domain', fetchedAt: NOW, upstreamStatus: 200,
    parsed: { domain: 'example.test', registrar: { name: 'Updated registrar' }, nameservers: ['ns2.example.test'] },
    data: { rawContacts: 'private-example-contact' } };
}
async function refresh(id: LookupSourceRefreshId, body: unknown, input = original()) {
  return requestLookupSourceRefresh(plan(id), input, 'deep', {
    now: () => NOW, fetchImpl: async () => Response.json(body),
  });
}

test('observation overview preserves mixed and unknown fact clocks independently of refresh attempts', () => {
  const fact = originalSourceRefreshFacts('rdap', original(), 'deep', NOW).find(item => item.value !== null)!;
  const facts = [
    { ...fact, observedAt: EARLIER }, { ...fact, observedAt: NOW },
    { ...fact, observedAt: null }, { ...fact, observedAt: 'invalid' },
    { ...fact, observedAt: '2030-01-01T00:00:00.000Z' }, { ...fact, value: null, observedAt: NOW },
  ];
  const before = structuredClone(facts);
  assert.deepEqual(sourceRefreshObservationTimes(facts, NOW), {
    factCount: 5, unknownCount: 3, distinctTimes: 2, earliest: EARLIER, latest: NOW,
  });
  assert.deepEqual(sourceRefreshObservationTimes([{ ...fact, observedAt: '2026-07-29T10:00:00+10:00' }, fact], NOW), {
    factCount: 2, unknownCount: 0, distinctTimes: 1, earliest: EARLIER, latest: EARLIER,
  });
  assert.deepEqual(sourceRefreshObservationTimes([], NOW), {
    factCount: 0, unknownCount: 0, distinctTimes: 0, earliest: null, latest: null,
  });
  assert.deepEqual(facts, before);
});

test('retains validated registration facts and their actual clock without mutating the original or retaining contacts', async () => {
  const input = original(), before = structuredClone(input);
  const outcome = await refresh('rdap', rdap(), input);
  assert.ok(outcome.ok);
  assert.equal(outcome.value.state, 'complete');
  assert.equal(outcome.value.observedAt, NOW);
  assert.equal(outcome.value.attemptedAt, NOW);
  assert.ok(outcome.value.facts.some(fact => fact.field === 'registration.registrar' && fact.value === 'Updated registrar'));
  assert.ok(outcome.value.facts.every(fact => fact.source === 'Registry RDAP' && fact.observationHostname === 'example.test'));
  assert.doesNotMatch(JSON.stringify(outcome), /rawContacts|private-example-contact/);
  assert.deepEqual(input, before);
  const comparisons = compareCheckpointFacts(originalSourceRefreshFacts('rdap', input, 'deep', NOW), outcome.value.facts);
  assert.equal(comparisons.find(row => row.field === 'registration.registrar')?.state, 'changed');
});

test('WHOIS refresh uses source-hop clocks and compares only WHOIS fields', async () => {
  const outcome = await refresh('whois', {
    query: 'example.test', type: 'domain',
    chain: [{ server: 'registry.example.test', queriedAt: EARLIER, response: 'private-example-raw' }],
    parsed: { domainName: 'example.test', registrar: 'New WHOIS registrar', chainStatus: 'complete', registrationStatus: 'registered', fieldsTruncated: [] },
  });
  assert.ok(outcome.ok);
  assert.equal(outcome.value.state, 'complete');
  assert.equal(outcome.value.observedAt, EARLIER);
  const facts = outcome.value.facts.filter(fact => fact.value !== null);
  assert.ok(facts.length > 0);
  assert.ok(facts.every(fact => fact.source === 'WHOIS' && fact.observedAt === EARLIER));
  assert.doesNotMatch(JSON.stringify(outcome.value), /private-example-raw|Earlier registrar/);
  const previous = originalSourceRefreshFacts('whois', original(), 'deep', NOW);
  assert.equal(previous.find(fact => fact.field === 'registration.registrar')?.value, 'Earlier WHOIS registrar');
  assert.equal(compareCheckpointFacts(previous, facts).find(row => row.field === 'registration.registrar')?.state, 'incomparable');
});

test('original and refreshed publications must identify the registration domain before their values are compared', async () => {
  const registrar = (facts: readonly { field: string }[]) => facts.find(fact => fact.field === 'registration.registrar');
  for (const domain of ['other.test', undefined]) {
    const base = original();
    const input = { ...base,
      rdap: { ...base.rdap, parsed: { ...(domain ? { domain } : {}), registrar: { name: 'Foreign registrar' } } },
      whois: { parsed: { ...(domain ? { domainName: domain } : {}), registrar: 'Foreign registrar' } } };
    for (const [id, body] of [['rdap', rdap()], ['whois', { query: 'example.test', type: 'domain',
      chain: [{ server: 'registry.example.test', queriedAt: NOW, response: 'fixture' }],
      parsed: { domainName: 'example.test', registrar: 'Updated registrar', chainStatus: 'complete', registrationStatus: 'registered', fieldsTruncated: [] } }]] as const) {
      const before = originalSourceRefreshFacts(id, input, 'deep', NOW);
      assert.ok(before.every(fact => fact.value === null));
      assert.equal(sourceRefreshObservationTimes(before).factCount, 0);
      const outcome = await refresh(id, body, input);
      assert.ok(outcome.ok);
      const row = registrar(compareCheckpointFacts(before, outcome.value.facts)) as ReturnType<typeof compareCheckpointFacts>[number];
      assert.deepEqual([row.state, row.after], ['incomparable', 'Updated registrar']);
      assert.match(row.limitations[0]!, /does not identify/u);
      assert.doesNotMatch(JSON.stringify(row), /Foreign registrar/u);
    }
  }
  // A WHOIS reply that names no domain is retained as limited, without values to compare or pin.
  const unnamed = await refresh('whois', { query: 'example.test', type: 'domain',
    chain: [{ server: 'registry.example.test', queriedAt: NOW, response: 'fixture' }],
    parsed: { registrar: 'Unnamed registrar', chainStatus: 'complete', registrationStatus: 'registered', fieldsTruncated: [] } });
  assert.ok(unnamed.ok);
  assert.equal(unnamed.value.state, 'limited');
  assert.ok(unnamed.value.facts.every(fact => fact.value === null));
  const row = registrar(compareCheckpointFacts(originalSourceRefreshFacts('whois', original(), 'deep', NOW), unnamed.value.facts)) as ReturnType<typeof compareCheckpointFacts>[number];
  assert.deepEqual([row.state, row.before, row.after], ['incomparable', 'Earlier WHOIS registrar', null]);
  assert.match(row.limitations[0]!, /does not identify/u);
});

test('a refreshed publication is matched by its published name, not read as a typed address', async () => {
  const dates = { createdDateIso: '2020-01-01T00:00:00.000Z', updatedDateIso: '2025-01-01T00:00:00.000Z', expiryDateIso: '2030-01-01T00:00:00.000Z' };
  const publication = { ...dates, lifecycle: dates, statuses: ['active'], nameservers: ['ns1.example.test'] };
  const fields = ['registrar', 'statuses', 'created', 'updated', 'expires', 'nameservers'].map(field => `registration.${field}`);
  const whois = (parsed: object) => ({ query: 'example.test', type: 'domain',
    chain: [{ server: 'registry.example.test', queriedAt: NOW, response: 'fixture' }],
    parsed: { chainStatus: 'complete', registrationStatus: 'registered', fieldsTruncated: [], ...parsed } });
  const bodies = {
    rdap: (domain: string) => ({ ...rdap(), parsed: { ...publication, domain, registrar: { name: 'Updated registrar' } } }),
    whois: (domainName: string) => whois({ ...publication, domainName, registrar: 'Updated registrar' }),
  };
  for (const id of ['rdap', 'whois'] as const) {
    for (const name of ['example.test', 'EXAMPLE.TEST', 'EXAMPLE.TEST.']) {
      const outcome = await refresh(id, bodies[id](name));
      assert.ok(outcome.ok);
      assert.equal(outcome.value.state, 'complete', `${id} ${name}`);
      assert.deepEqual(checkpointPinInputs(outcome.value.facts, fields).map(pin => [pin.field, pin.observedAt]), fields.map(field => [field, NOW]));
    }
    for (const name of ['https://example.test', 'https://example.test/', 'example.test/path', 'example.test:443', 'www.example.test', '']) {
      const outcome = await refresh(id, bodies[id](name));
      assert.ok(outcome.ok);
      assert.deepEqual([outcome.value.state, outcome.value.facts], ['unavailable', []], `${id} ${name}`);
    }
    // Internationalised names are matched in their ASCII form only.
    const query = 'xn--bcher-kva.test';
    for (const [name, state] of [[query, 'complete'], ['bücher.test', 'unavailable']] as const) {
      const outcome = await refresh(id, { ...bodies[id](name), query }, { ...original(), query, inputHostname: query, registrableDomain: query });
      assert.ok(outcome.ok);
      assert.equal(outcome.value.state, state, `${id} ${name}`);
    }
  }
  // Not-found replies carry no published name, and a named partial chain stays usable as partial.
  for (const [id, body] of [['rdap', { ...rdap(), upstreamStatus: 404, parsed: null }], ['whois', whois({ registrationStatus: 'not_found' })]] as const) {
    const outcome = await refresh(id, body);
    assert.ok(outcome.ok);
    assert.equal(outcome.value.state, 'complete', id);
    const rows = compareCheckpointFacts(originalSourceRefreshFacts(id, original(), 'deep', NOW), outcome.value.facts);
    assert.equal(rows.find(row => row.field === 'registration.registrar')?.state, 'missing', id);
  }
  const partial = await refresh('whois', whois({ ...publication, domainName: 'EXAMPLE.TEST.', registrar: 'Updated registrar', chainStatus: 'partial' }));
  assert.ok(partial.ok);
  assert.equal(partial.value.state, 'limited');
  assert.deepEqual(partial.value.facts.map(fact => [fact.field, fact.source, fact.completeness, fact.value !== null]),
    fields.map(field => [field, 'WHOIS', 'partial', true]));
});

test('an original registration domain in another accepted spelling is compared under its canonical name', async () => {
  const input = { ...original(), registrableDomain: 'EXAMPLE.TEST.' };
  const before = originalSourceRefreshFacts('rdap', input, 'deep', NOW);
  assert.deepEqual(before, originalSourceRefreshFacts('rdap', original(), 'deep', NOW));
  const outcome = await refresh('rdap', rdap(), input);
  assert.ok(outcome.ok);
  assert.deepEqual(checkpointPinInputs(outcome.value.facts, ['registration.registrar']).map(pin => [pin.field, pin.observationHostname]),
    [['registration.registrar', 'example.test']]);
  const row = compareCheckpointFacts(before, outcome.value.facts).find(item => item.field === 'registration.registrar');
  assert.deepEqual([row?.state, row?.before, row?.after], ['changed', 'Earlier registrar', 'Updated registrar']);
});

test('a WHOIS refresh dates creation at the registry, not discovery or a later registrar', async () => {
  const registryAt = '2026-07-29T00:00:03.000Z';
  const createdDateIso = '2026-07-29T00:00:02.000Z';
  const authoritativeHop = 'whois.registry.example';
  const discovery = { server: 'whois.iana.org', queriedAt: EARLIER, response: 'refer: whois.registry.example' };
  const registry = { server: authoritativeHop, queriedAt: registryAt, response: 'Domain Name: EXAMPLE.TEST' };
  const registrar = { server: 'whois.registrar.example', queriedAt: NOW, response: 'Registrar: Example' };
  const whois = {
    query: 'example.test', type: 'domain', chain: [discovery, registry, registrar],
    parsed: { domainName: 'example.test', chainStatus: 'complete', registrationStatus: 'registered', authoritativeHop, createdDateIso },
  };
  const input = { ...original(), whois };
  const refreshed = await refresh('whois', whois, input);
  assert.ok(refreshed.ok);
  assert.equal(refreshed.value.state, 'complete');
  assert.equal(refreshed.value.observedAt, registryAt);
  const previous = originalSourceRefreshFacts('whois', input, 'deep', NOW);
  assert.equal(previous.find(fact => fact.field === 'registration.created')?.observedAt, registryAt);
  const comparison = compareCheckpointFacts(previous, refreshed.value.facts);
  assert.equal(comparison.find(row => row.field === 'registration.created')?.state, 'equal');

  const undated = { ...whois, chain: [discovery, { ...registry, queriedAt: null }, registrar] };
  const noDiscoveryClock = await refresh('whois', { ...whois, chain: [{ ...discovery, queriedAt: null }, registry, registrar] });
  assert.ok(noDiscoveryClock.ok);
  assert.equal(noDiscoveryClock.value.state, 'complete');
  assert.equal(noDiscoveryClock.value.observedAt, registryAt);
  const missingTime = originalSourceRefreshFacts('whois', {
    ...input, whois: undated, diagnostics: { whois: { status: 'partial', queriedAt: null } },
  }, 'deep');
  assert.equal(missingTime.find(fact => fact.field === 'registration.created')?.observedAt, null);

  const late = await refresh('whois', {
    ...whois, parsed: { ...whois.parsed, createdDateIso: '2026-07-29T00:00:03.001Z' },
  });
  assert.ok(late.ok);
  assert.equal(late.value.facts.find(fact => fact.field === 'registration.created')?.completeness, 'partial');

  for (const chain of [
    undated.chain,
    [{ ...discovery, queriedAt: '' }, registry, registrar],
    [discovery, registry, { ...registrar, queriedAt: null }],
    [{ ...discovery, queriedAt: NOW }, registry, registrar],
    [discovery, { ...registry, queriedAt: 'invalid' }, registrar],
    [discovery, registry, { ...registrar, queriedAt: '2026-07-31T00:00:00Z' }],
  ]) {
    const result = await refresh('whois', { ...whois, chain });
    assert.ok(result.ok);
    assert.equal(result.value.state, 'limited');
    assert.equal(result.value.observedAt, null);
    assert.ok(result.value.facts.every(fact => fact.completeness !== 'complete'));
  }
});

test('source refresh qualifies registration dates at the server, independently of the browser clock', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const authoritativeHop = 'whois.registry.example';
  const whois = {
    query: 'example.test', type: 'domain',
    chain: [
      { server: 'whois.iana.org', queriedAt: EARLIER, response: 'refer: whois.registry.example' },
      { server: authoritativeHop, queriedAt: NOW, response: 'Domain Name: EXAMPLE.TEST' },
    ],
    parsed: { domainName: 'example.test', registrar: 'New registrar', authoritativeHop, chainStatus: 'complete', registrationStatus: 'registered' },
  };
  for (const [id, response] of [['whois', whois], ['rdap', rdap()]] as const) {
    const input = { ...original(), [id]: response };
    for (const skew of [-300_000, -1_000, 0, 300_000]) {
      t.mock.timers.setTime(Date.parse(NOW) + skew);
      const request = (generatedAt: unknown) => requestLookupSourceRefresh(plan(id), input, 'deep', {
        fetchImpl: async () => Response.json({ ...response, generatedAt }),
      });
      const result = await request(NOW);
      assert.ok(result.ok);
      assert.equal(result.value.attemptedAt, new Date().toISOString());
      assert.equal(result.value.state, 'complete');
      assert.equal(result.value.observedAt, NOW);
      const cached = await request('2026-07-30T01:00:00.000Z');
      assert.ok(cached.ok);
      assert.equal(cached.value.observedAt, NOW);
      for (const facts of [result.value.facts, originalSourceRefreshFacts(id, input, 'deep')]) {
        assert.equal(facts.find(fact => fact.field === 'registration.registrar')?.observedAt, NOW);
        assert.equal(sourceRefreshObservationTimes(facts).latest, NOW);
      }
      for (const cutoff of ['2026-07-29T23:59:59.999Z', 'invalid', null]) {
        const limited = await request(cutoff);
        assert.ok(limited.ok);
        assert.equal(limited.value.state, 'limited');
        assert.equal(limited.value.observedAt, null);
        assert.ok(limited.value.facts.every(fact => !fact.observedAt && fact.completeness !== 'complete'));
      }
      const saved = originalSourceRefreshFacts(id, { ...input, observedAt: EARLIER }, 'deep');
      assert.ok(saved.every(fact => !fact.observedAt && fact.completeness !== 'complete'));
    }
  }
});

test('source incompleteness, truncation and unknown clocks cannot become complete because HTTP succeeded', async () => {
  for (const body of [
    { ...rdap(), fetchedAt: null },
    { ...rdap(), fetchedAt: '2027-01-01T00:00:00.000Z' },
    { ...rdap(), complete: false },
    { ...rdap(), parsed: { ...rdap().parsed, serverTruncated: true } },
    { ...rdap(), parsed: { ...rdap().parsed, entitiesTruncated: true } },
    { ...rdap(), parsed: { ...rdap().parsed, fieldsTruncated: ['events'] } },
  ]) {
    const outcome = await refresh('rdap', body);
    assert.ok(outcome.ok);
    assert.equal(outcome.value.state, 'limited');
    assert.ok(outcome.value.facts.every(fact => fact.completeness !== 'complete'));
  }
  for (const flags of [{ complete: false }, { truncated: true }]) {
    const outcome = await refresh('whois', {
      query: 'example.test', type: 'domain', ...flags,
      chain: [{ server: 'registry.example.test', queriedAt: EARLIER, response: 'Example registration' }],
      parsed: { domainName: 'example.test', registrar: 'Example registrar', chainStatus: 'complete', registrationStatus: 'registered', fieldsTruncated: [] },
    });
    assert.ok(outcome.ok);
    assert.equal(outcome.value.state, 'limited');
    assert.ok(outcome.value.facts.every(fact => fact.completeness !== 'complete'));
  }
});

test('original time summaries reject impossible observations even when the browser has caught up', () => {
  const impossible = '2099-01-01T00:00:00.000Z';
  const input = { ...original(), generatedAt: NOW, rdap: { ...rdap(), fetchedAt: impossible },
    diagnostics: { rdap: { status: 'partial', fetchedAt: impossible } } };
  const facts = originalSourceRefreshFacts('rdap', input, 'deep', impossible);
  const summary = sourceRefreshObservationTimes(facts);
  assert.ok(summary.factCount > 0);
  assert.equal(summary.unknownCount, summary.factCount);
  assert.equal(summary.latest, null);
});

test('domain refresh and original facts use the server cutoff, not a slow browser', async () => {
  const body = {
    ...original().availability,
    dns: { status: 'success', observedAt: NOW, complete: true, records: { a: ['192.0.2.10'] } },
    http: { status: 'success', observedAt: NOW, complete: true, response: { status: 200 } },
    tls: { status: 'success', observedAt: NOW, complete: true, protocol: 'TLSv1.3' },
  };
  const slow = '2026-07-29T23:55:00.000Z';
  for (const generatedAt of [NOW, EARLIER, null, 'invalid']) {
    const expected = generatedAt === NOW ? NOW : null;
    const result = await requestLookupSourceRefresh(plan('availability'), original(), 'deep', {
      now: () => expected ? slow : NOW, fetchImpl: async () => Response.json({ ...body, generatedAt }),
    });
    assert.ok(result.ok);
    assert.equal(result.value.state, expected ? 'complete' : 'limited');
    const facts = originalSourceRefreshFacts('availability', { ...original(), availability: body, generatedAt }, 'deep', expected ? slow : NOW);
    for (const set of [facts, result.value.facts]) {
      assert.equal(set.find(fact => fact.field === 'dns.addresses')?.observedAt, expected);
      assert.equal(sourceRefreshObservationTimes(set).latest, expected);
    }
  }
});

test('domain refresh uses actual child states and clocks, not the enabled Deep flag', async () => {
  const body = {
    applicable: true, domain: 'example.test', observationHostname: 'portal.example.test', deepScanComplete: true,
    dns: { status: 'success', observedAt: NOW, complete: true, records: { a: ['192.0.2.10'] } },
    http: { status: 'error', observedAt: NOW, complete: false },
    tls: { status: 'unavailable', observedAt: NOW, complete: false },
  };
  const limited = await refresh('availability', body);
  assert.ok(limited.ok);
  assert.equal(limited.value.state, 'limited');
  assert.ok(limited.value.facts.some(fact => fact.field === 'dns.addresses' && fact.value === '192.0.2.10'));
  const incompleteDns = await refresh('availability', { ...body, dns: { ...body.dns, complete: false } });
  assert.ok(incompleteDns.ok);
  assert.equal(incompleteDns.value.facts.find(fact => fact.field === 'dns.addresses')?.completeness, 'partial');
  const complete = await refresh('availability', { ...body,
    http: { status: 'success', observedAt: NOW, complete: true, response: { status: 200 } },
    tls: { status: 'success', observedAt: NOW, complete: true, protocol: 'TLSv1.3' },
  });
  assert.equal(complete.ok && complete.value.state, 'complete');
  const truncatedPage = await refresh('availability', { ...body,
    http: { status: 'success', observedAt: NOW, complete: true, response: { status: 200, bodyTruncated: true } },
    tls: { status: 'success', observedAt: NOW, complete: true, protocol: 'TLSv1.3' },
  });
  assert.equal(truncatedPage.ok && truncatedPage.value.state, 'limited');
  const incompletePage = await refresh('availability', { ...body, pageTitle: 'Partial page',
    http: { status: 'success', observedAt: NOW, complete: true, response: { status: 200, bodyTruncated: true } },
  });
  assert.ok(incompletePage.ok);
  assert.equal(incompletePage.value.facts.find(fact => fact.field === 'page.title')?.completeness, 'partial');
});

test('response identity and nested shapes are admitted before retaining any source facts', async () => {
  for (const body of [
    { ...rdap(), query: 'another.test' },
    { ...rdap(), type: 'asn' },
    { ...rdap(), parsed: {} },
    { ...rdap(), parsed: { ...rdap().parsed, domain: 'another.test' } },
    { ...rdap(), parsed: { ...rdap().parsed, statuses: ['valid', { invalid: true }] } },
    { ...rdap(), complete: 'false' },
    { ...rdap(), parsed: { ...rdap().parsed, serverTruncated: 'true' } },
    { ...rdap(), parsed: { ...rdap().parsed, objectClassName: 'autnum' } },
    { ...rdap(), upstreamStatus: 404 },
    [],
  ]) {
    const outcome = await refresh('rdap', body);
    assert.ok(outcome.ok);
    assert.equal(outcome.value.state, 'unavailable');
    assert.deepEqual(outcome.value.facts, []);
  }
  const wrongHost = await refresh('availability', { applicable: true, domain: 'example.test', observationHostname: 'example.test' });
  assert.equal(wrongHost.ok && wrongHost.value.state, 'unavailable');
});

test('selected-page evidence is not refreshed at a homepage and registry refresh sends only the registration domain', async () => {
  const base = original();
  const input = { ...base, availability: { ...base.availability, webObservationMode: 'selected_url' } };
  const requests: string[] = [];
  const options = { now: () => NOW, fetchImpl: async (url: RequestInfo | URL) => { requests.push(String(url)); return Response.json(rdap()); } };
  const blocked = await requestLookupSourceRefresh(plan('availability'), input, 'deep', options);
  assert.equal(blocked.ok, false);
  assert.deepEqual(requests, []);
  assert.equal((await requestLookupSourceRefresh(plan('rdap'), input, 'deep', options)).ok, true);
  assert.deepEqual(requests, ['/api/rdap?q=example.test']);
});

test('domain refresh retains the earlier observation hostname, including an older root-scoped result', async () => {
  for (const host of ['portal.example.test', 'example.test']) {
    const base = original();
    const input = { ...base, availability: { ...base.availability, observationHostname: host } };
    let request = '';
    await requestLookupSourceRefresh(plan('availability'), input, 'deep', {
      fetchImpl: async url => { request = String(url); return Response.json({ applicable: true, domain: 'example.test', observationHostname: host }); },
    });
    assert.equal(request, '/api/availability?q=' + host);
    const admitted = await refresh('availability', { applicable: true, domain: 'example.test', observationHostname: host }, input);
    assert.equal(admitted.ok && admitted.value.state, 'limited');
  }
});

test('cancellation, timeout and HTTP failures keep raw errors out of the review', async () => {
  const controller = new AbortController();
  const cancelled = requestLookupSourceRefresh(plan('rdap'), original(), 'deep', {
    signal: controller.signal, fetchImpl: () => new Promise(() => {}),
  });
  controller.abort();
  assert.deepEqual(await cancelled, { ok: false, message: 'Source refresh cancelled. No new observation was retained.' });
  const timedOut = await requestLookupSourceRefresh(plan('rdap'), original(), 'deep', {
    timeoutMs: 1, now: () => NOW, fetchImpl: () => new Promise(() => {}),
  });
  assert.equal(timedOut.ok && timedOut.value.observedAt, null);
  assert.match(timedOut.ok ? timedOut.value.detail : '', /timed out/);
  const failed = await requestLookupSourceRefresh(plan('rdap'), original(), 'deep', {
    now: () => NOW, fetchImpl: async () => Response.json({ error: 'https://private.example/path?token=private-example' }, { status: 503 }),
  });
  assert.ok(failed.ok);
  assert.equal(failed.value.state, 'unavailable');
  assert.doesNotMatch(JSON.stringify(failed), /private-example|private.example/);
});

test('oversized, structurally deep and duplicate-key responses cannot enter refresh history', async () => {
  const bodies = [
    new Response('oversized', { headers: { 'content-length': String(2 * 1024 * 1024 + 1) } }),
    new Response('{"query":"example.test","query":"another.test"}'),
    new Response('['.repeat(200) + '0' + ']'.repeat(200)),
  ];
  for (const body of bodies) {
    const result = await requestLookupSourceRefresh(plan('rdap'), original(), 'deep', { fetchImpl: async () => body });
    assert.ok(result.ok);
    assert.equal(result.value.state, 'unavailable');
    assert.deepEqual(result.value.facts, []);
  }
});

test('history does not evict or coalesce earlier valid observations, even with equal request times', async () => {
  const outcome = await refresh('rdap', rdap());
  assert.ok(outcome.ok);
  let ledger: LookupSourceRefreshLedger | null = null;
  for (let index = 0; index < MAX_LOOKUP_SOURCE_REFRESH_HISTORY; index++) {
    ledger = mergeLookupSourceRefreshLedger(ledger, outcome.value);
  }
  assert.equal(ledger?.entries.length, MAX_LOOKUP_SOURCE_REFRESH_HISTORY);
  const before = structuredClone(ledger);
  assert.throws(() => mergeLookupSourceRefreshLedger(ledger, outcome.value), /Existing observations were kept/);
  assert.deepEqual(ledger, before);
});

test('IP and ASN refreshes bind a returned registry range and retain only normalised identifiers', async () => {
  for (const [type, query, parsed] of [
    ['ipv4', '192.0.2.10', { startAddress: '192.0.2.0', endAddress: '192.0.2.255', name: 'Example network' }],
    ['ipv6', '2001:db8::10', { startAddress: '2001:db8::', endAddress: '2001:db8::ffff', name: 'Example network' }],
    ['asn', 'AS64512', { startAutnum: 64512, endAutnum: 64513, name: 'Example network' }],
  ] as const) {
    const input: LookupHttpResponse = { query, type, rdap: {}, whois: {}, availability: {}, diagnostics: {} };
    const body = { query, type, fetchedAt: NOW, upstreamStatus: 200, parsed };
    const accepted = await refresh('rdap', body, input);
    assert.ok(accepted.ok);
    assert.equal(accepted.value.state, 'complete');
    assert.ok(accepted.value.facts.some(fact => fact.value === 'Example network'));
    const mismatched = await refresh('rdap', { ...body, parsed: { ...parsed,
      startAddress: '198.51.100.0', endAddress: '198.51.100.255', startAutnum: 64520, endAutnum: 64521,
    } }, input);
    assert.equal(mismatched.ok && mismatched.value.state, 'unavailable');
  }
});
