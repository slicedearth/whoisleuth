import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  buildLookupCheckpointFacts,
  buildLookupReplayCheckpointFacts,
  compareAcquisitionTransitionPins,
  checkpointPinInputs,
  compareCheckpointFacts,
  compareCheckpointPins,
  MAX_CHECKPOINT_FACTS,
  type AcquisitionTransitionComparison,
} from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { buildCampaignTemporalReview } from '../packages/investigation/campaign-temporal-review.mts';
import { createCase } from '../packages/cases/case-model.mts';
import { buildLookupAssetGraph } from '../packages/investigation/lookup-asset-graph.mts';
import type { LookupEvidenceReplay } from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import { normalizeCaseEvidencePins } from '../frontend/src/lib/analysis/case-response-model.ts';
import { buildLookupEvidence, LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../lib/evidence-export.mts';
import { collectDnsIntelligence } from '../lib/dns-intelligence.mts';
import { buildHttpObservation } from '../lib/http-intelligence.mts';
import { extractHtmlSignals } from '../lib/html-signals.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { normalizeSnapshot } from '../packages/cases/case-evidence-model.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { parseLookupHttpResponse, type LookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { MAX_CASE_CHECKPOINT_FACTS } from '../packages/contracts/case-portability.mts';

const OBSERVED_AT = '2026-07-29T01:00:00.000Z';

test('redirected page pins use the inspected host in live and portable Lookups, separately from the HTTP request', async () => {
  const original = response();
  const html = '<title>Checkpoint page</title><main>Example account page</main>';
  const signals = await extractHtmlSignals(html, 'page.example', { baseUrl: 'https://page.example/',
    documentOrigin: 'https://page.example', observedAt: OBSERVED_AT, includePageIdentity: true });
  const result = response({ availability: {
    ...original.availability, ...signals, domain: 'checkpoint.example', observationHostname: 'checkpoint.example', websiteProbeStatus: 'fetched',
    http: { ...buildHttpObservation({ requestedUrl: 'https://checkpoint.example/', finalUrl: 'https://page.example/landing?discard=yes',
      response: new Response(html) }, { observedAt: OBSERVED_AT, bodyInspected: true, capturedBodyBytes: html.length }), transportSecurity: 'https' },
  } });
  const serialised = JSON.stringify(buildLookupEvidence(result, { generatedAt: OBSERVED_AT }));
  const bytes = new TextEncoder().encode(serialised);
  const { sha256ArtifactBytes } = await import('../packages/evidence/artifact-integrity.mts');
  const digest = await sha256ArtifactBytes(bytes);
  const replay = await runLookupEvidenceReplayOperation({ kind: 'read', file: new Blob([bytes]), expectedSha256: digest.slice('sha256:'.length) });
  assert.equal(replay.kind, 'read', replay.kind === 'error' ? replay.detail : undefined);
  if (replay.kind !== 'read') throw new Error('Saved Lookup did not replay.');
  const snapshot = normalizeSnapshot(replay.result.caseEvidence, { caseDomain: 'checkpoint.example' });
  assert.ok(snapshot);
  assert.deepEqual([snapshot.httpFinalOrigin, snapshot.observationHostname, snapshot.scanDepth], ['https://page.example', 'checkpoint.example', 'unknown']);
  const live = buildLookupCheckpointFacts(result, { collectionDepth: 'deep' });
  for (const facts of [live, buildLookupReplayCheckpointFacts(replay.result)]) {
    const page = facts.find(item => item.field === 'page.title');
    const http = facts.find(item => item.field === 'http.final_origin');
    assert.ok(page && http, 'Both the page evidence and the HTTP outcome are retained.');
    assert.deepEqual([page.observationHostname, page.value], ['page.example', 'Checkpoint page']);
    assert.match(page.limitations.join(' '), /https:\/\/page\.example.*checkpoint\.example/u);
    assert.deepEqual([http.observationHostname, http.value], ['checkpoint.example', 'https://page.example']);
    assert.doesNotMatch(JSON.stringify(facts), /landing|discard=yes/u);
  }
  const pins = normalizeCaseEvidencePins(checkpointPinInputs(live, ['page.title'], { checkpointId: 'redirect' }), OBSERVED_AT);
  const unscoped = buildLookupCheckpointFacts(original, { collectionDepth: 'deep' });
  assert.equal(compareCheckpointPins(pins, unscoped)[0]?.state, 'incomparable');
});

test('failed queries under a successful collection do not create deployment events from retained records', () => {
  const failed = { status: 'success', detail: 'records', error: 'SERVFAIL' };
  const facts = buildLookupCheckpointFacts(response({ availability: { ...response().availability,
    domain: 'checkpoint.example', hasDmarc: true, dns: { source: 'dns', status: 'success', complete: true, observedAt: OBSERVED_AT,
      records: { a: ['192.0.2.2'], aaaa: [], ns: ['ns.example'], caa: [{ tag: 'issue', value: 'ca.example' }] },
      diagnostics: { a: failed, aaaa: { status: 'not_found', detail: 'no_data' }, ns: failed, caa: failed, spf: failed, dmarc: failed } } } }));
  const fields = ['dns.addresses', 'dns.a', 'dns.nameservers', 'dns.caa', 'dns.spf', 'dns.dmarc'];
  const record = createCase({ domain: 'checkpoint.example' }, OBSERVED_AT);
  const pins = normalizeCaseEvidencePins(checkpointPinInputs(facts, fields), OBSERVED_AT);
  assert.deepEqual(pins.map(pin => pin.field).sort(), fields.sort());
  assert.ok(pins.every(pin => pin.completeness !== 'complete'));
  assert.deepEqual(buildCampaignTemporalReview([record.domain], [{ ...record, evidencePins: pins }]).events, []);
});

test('each DNS checkpoint follows its own query, from an admitted Lookup to every comparison', async () => {
  const LATER = '2026-07-30T01:00:00.000Z';
  const FIELDS = { ns: 'dns.nameservers', caa: 'dns.caa', spf: 'dns.spf', dmarc: 'dns.dmarc' } as const;
  type Family = keyof typeof FIELDS;
  const families = Object.keys(FIELDS) as Family[];
  const complete: Record<Family, unknown[]> = { ns: ['ns1.checkpoint.example'], caa: [{ critical: 0, issue: 'ca.example' }],
    spf: [['v=spf1 -all']], dmarc: [['v=DMARC1; p=none']] };
  // One value of each answer cannot be retained, so the query records a discarded value beside its success.
  const unusable: Record<Family, unknown> = { ns: 'not a hostname', caa: { critical: 999, issue: 'ca.example' }, spf: ['v=spf1 \u0001'], dmarc: ['v=DMARC1; p=none; \u0001'] };
  // A TXT value without an exact policy version is not a policy, so it is ignored rather than counted as discarded.
  const notPolicies = { spf: ['v=spf10 \u0001'], dmarc: ['v=DMARC1 \u0001'] };
  const lookup = async (observedAt: string, answers: Partial<Record<Family, unknown[]>> = {}, mirrors: Record<string, unknown> = {},
    details: Partial<Record<Family, string | null>> = {}) => {
    const answer = { ...complete, ...answers };
    const dns = await collectDnsIntelligence('checkpoint.example', { observedAt: () => observedAt, resolvers: {
      resolve4: async () => ['192.0.2.10'], resolve6: async () => ['2001:db8::10'], resolveCname: async () => [],
      resolveMx: async () => [{ priority: 10, exchange: 'mx.checkpoint.example' }], resolveNs: async () => answer.ns, resolveCaa: async () => answer.caa,
      resolveTxt: async name => name.startsWith('_dmarc.') ? answer.dmarc : answer.spf,
    } });
    const diagnostics = Object.fromEntries(Object.entries(dns.diagnostics as Record<string, { detail?: string }>).map(([family, { detail, ...diagnostic }]) => {
      const recorded = Object.hasOwn(details, family) ? details[family as Family] : detail;
      return [family, recorded == null ? diagnostic : { ...diagnostic, detail: recorded }];
    }));
    // The collection reports success as a whole. Only the query's own diagnostics record its limit.
    const { networkContext: _network, securityTxt: _disclosure, ...base } = response({ generatedAt: observedAt, availability: {
      applicable: true, domain: 'checkpoint.example', state: 'registered', confidence: 'high',
      dns: { ...dns, diagnostics, status: 'success', complete: true }, hasSpf: dns.hasSpf, hasDmarc: dns.hasDmarc, ...mirrors } } as unknown as Partial<LookupHttpResponse>);
    const admitted = parseLookupHttpResponse(JSON.parse(JSON.stringify(base)));
    assert.ok(admitted.ok, JSON.stringify(admitted));
    return buildLookupCheckpointFacts(admitted.value, { collectionDepth: 'deep' });
  };
  const states = (before: Awaited<ReturnType<typeof lookup>>, after: typeof before) => {
    const fields = Object.values(FIELDS);
    const pins = normalizeCaseEvidencePins(checkpointPinInputs(before, [...fields, 'dns.a'], { checkpointId: 'dns-queries' }), OBSERVED_AT);
    const read = (rows: readonly { field: string; state: string }[]) => Object.fromEntries(rows.map(row => [row.field, row.state]));
    const pinned = read(compareCheckpointPins(pins, after)), direct = read(compareCheckpointFacts(before, after));
    for (const field of Object.keys(pinned)) assert.equal(pinned[field], direct[field], field);
    const transitions = compareAcquisitionTransitionPins(pins.map(pin => ({ ...pin, transitionExpectation: 'change' as const })), after)
      .filter(row => row.transitionState === 'verified_change').map(row => row.field);
    return { state: (field: string) => pinned[field], transitions };
  };
  const first = await lookup(OBSERVED_AT);
  const unchanged = states(first, await lookup(LATER));
  for (const field of [...Object.values(FIELDS), 'dns.a']) assert.equal(unchanged.state(field), 'equal', field);

  for (const family of families) {
    const field = FIELDS[family];
    const limited = await lookup(LATER, { [family]: [...complete[family], unusable[family]] });
    const fact = limited.find(item => item.field === field)!;
    assert.equal(fact.value, first.find(item => item.field === field)?.value, 'the returned value stays as context');
    assert.deepEqual([fact.sourceState, fact.completeness], ['success', 'partial'], field);
    for (const compared of [states(first, limited), states(limited.map(item => ({ ...item, observedAt: OBSERVED_AT })), await lookup(LATER))]) {
      assert.equal(compared.state(field), 'incomparable', field);
      assert.deepEqual(compared.transitions, []);
      for (const other of families.filter(item => item !== family)) assert.equal(compared.state(FIELDS[other]), 'equal', field + ' beside ' + other);
      assert.equal(compared.state('dns.a'), 'equal');
    }
  }
  for (const family of ['spf', 'dmarc'] as const) {
    const field = FIELDS[family];
    const beside = await lookup(LATER, { [family]: [...complete[family], notPolicies[family]] });
    const alone = await lookup(LATER, { [family]: [notPolicies[family]] });
    for (const [later, value, state] of [[beside, first.find(item => item.field === field)?.value, 'equal'], [alone, 'Not observed', 'changed']] as const) {
      const fact = later.find(item => item.field === field)!;
      assert.deepEqual([fact.value, fact.completeness], [value, 'complete'], field);
      assert.equal(states(first, later).state(field), state, field);
    }
  }
  const changed = { ns: ['ns2.checkpoint.example'], caa: [{ critical: 0, issue: 'other-ca.example' }] };
  const moved = states(first, await lookup(LATER, changed));
  assert.deepEqual([moved.state('dns.nameservers'), moved.state('dns.caa'), moved.transitions.sort()], ['changed', 'changed', ['dns.caa', 'dns.nameservers']]);
  const partlyMoved = states(first, await lookup(LATER, { ns: [...changed.ns, unusable.ns], caa: [...changed.caa, unusable.caa] }));
  assert.deepEqual([partlyMoved.state('dns.nameservers'), partlyMoved.state('dns.caa'), partlyMoved.transitions], ['incomparable', 'incomparable', []]);

  // A complete empty answer supports an absence. A limited one does not, even if a derived field claims it.
  const absent = await lookup(LATER, { spf: [], dmarc: [] });
  for (const field of ['dns.spf', 'dns.dmarc'] as const) {
    assert.deepEqual([absent.find(item => item.field === field)?.value, absent.find(item => item.field === field)?.completeness], ['Not observed', 'complete']);
    assert.equal(states(first, absent).state(field), 'changed');
  }
  const claimed = await lookup(LATER, { spf: [unusable.spf], dmarc: [...complete.dmarc, unusable.dmarc] }, { hasSpf: false, hasDmarc: false });
  for (const field of ['dns.spf', 'dns.dmarc'] as const) {
    assert.deepEqual([claimed.find(item => item.field === field)?.value, claimed.find(item => item.field === field)?.completeness], [null, 'partial']);
    assert.ok(!['equal', 'changed'].includes(String(states(first, claimed).state(field))), field);
  }

  // A query cannot report an answer and a failure, or records and a missing name, at the same time.
  for (const family of families) {
    const field = FIELDS[family], other = families.filter(item => item !== family);
    for (const answers of [{}, changed, { spf: [], dmarc: [] }]) for (const detail of ['timeout', 'name_not_found', 'records']) {
      const later = await lookup(LATER, answers, {}, { [family]: detail });
      const settled = states(first, await lookup(LATER, answers));
      const compared = states(first, later);
      const consistent = detail === (Object.hasOwn(answers, family) && !(answers as Partial<Record<Family, unknown[]>>)[family]!.length ? 'name_not_found' : 'records');
      if (consistent) assert.equal(compared.state(field), settled.state(field), field + ' ' + detail);
      else {
        assert.notEqual(later.find(item => item.field === field)?.completeness, 'complete', field + ' ' + detail);
        assert.ok(!['equal', 'changed'].includes(String(compared.state(field))), field + ' ' + detail);
        assert.ok(!compared.transitions.includes(field), field + ' ' + detail);
      }
      for (const item of other) assert.equal(compared.state(FIELDS[item]), settled.state(FIELDS[item]), FIELDS[item] + ' beside ' + field);
      assert.equal(compared.state('dns.a'), 'equal');
    }
    // Diagnostics saved before the detail was kept, or with an unknown one, still support their answers.
    for (const detail of [null, 'A future detail']) {
      assert.equal(states(first, await lookup(LATER, {}, {}, { [family]: detail })).state(field), 'equal', field);
      if (family === 'ns' || family === 'caa') assert.deepEqual(states(first, await lookup(LATER, changed, {}, { [family]: detail })).transitions.sort(), ['dns.caa', 'dns.nameservers']);
    }
  }
});

test('per-family DNS checkpoints preserve negative outcomes and IPv6 independently of unrelated failures', () => {
  const result = response({ availability: { ...response().availability, dns: { status: 'partial', complete: false, observedAt: OBSERVED_AT,
    records: { a: [], aaaa: ['2001:db8::1'] }, diagnostics: {
      a: { status: 'not_found', detail: 'no_data' }, aaaa: { status: 'success', detail: 'records' }, mx: { status: 'error' },
    } } } });
  const facts = buildLookupCheckpointFacts(result, { collectionDepth: 'deep' });
  assert.ok(facts.length <= MAX_CHECKPOINT_FACTS);
  assert.equal(facts.at(-1)?.field, 'disclosure.security_txt_contacts');
  const ipv4 = facts.find(fact => fact.field === 'dns.a')!;
  const ipv6 = facts.find(fact => fact.field === 'dns.aaaa')!;
  assert.equal(ipv4.value, 'No data for this record type (NODATA)');
  assert.equal(ipv4.completeness, 'complete');
  assert.equal(ipv6.value, '2001:db8::1');
  assert.equal(ipv6.completeness, 'complete');
  const pins = normalizeCaseEvidencePins(checkpointPinInputs(facts, ['dns.a', 'dns.aaaa'], { checkpointId: 'dns-checkpoint' }), OBSERVED_AT);
  assert.equal(pins.length, 2);
  const later = facts.map(fact => ({ ...fact, observedAt: '2026-07-30T01:00:00.000Z' }));
  assert.ok(compareCheckpointPins(pins, later).every(item => item.state === 'equal'));
  for (const family of ['dns.a', 'dns.aaaa']) {
    const failure = later.map(fact => fact.field === family ? { ...fact, value: 'DNS query timed out', sourceState: 'error', completeness: 'partial' as const } : fact);
    assert.equal(compareCheckpointPins(pins, failure).find(item => item.field === family)?.state, 'unavailable');
  }
  assert.throws(() => checkpointPinInputs(facts, Array.from({ length: MAX_CASE_CHECKPOINT_FACTS + 1 }, (_, index) => `field-${index}`)), /No selection was saved/u);
});

function response(overrides: Partial<LookupHttpResponse> = {}): LookupHttpResponse {
  return {
    query: 'checkpoint.example',
    type: 'domain',
    inputHostname: 'checkpoint.example',
    registrableDomain: 'checkpoint.example',
    isSubdomain: false,
    rdap: {
      fetchedAt: OBSERVED_AT,
      parsed: {
        domain: 'checkpoint.example',
        registrar: { name: 'Example Registrar' },
        lifecycle: {
          createdDateIso: '2025-01-01T00:00:00.000Z',
          expiryDateIso: '2030-01-01T00:00:00.000Z',
        },
        statuses: ['active'],
        nameservers: ['ns1.checkpoint.example'],
      },
    },
    whois: { parsed: {}, chain: [] },
    availability: {
      applicable: true,
      state: 'registered',
      confidence: 'high',
      nameservers: ['ns1.checkpoint.example'],
      hasSpf: true,
      hasDmarc: false,
      mxHosts: ['mx.checkpoint.example'],
      pageTitle: 'Checkpoint page',
      hasPasswordField: true,
      hasExternalFormAction: true,
      phishingLanguageMatch: 'Account access language observed',
      dns: {
        source: 'dns', status: 'success', observedAt: OBSERVED_AT,
        diagnostics: { mx: { status: 'success', detail: 'records' } },
        records: {
          mx: [{ priority: 10, exchange: 'mx.checkpoint.example' }],
          ns: ['ns1.checkpoint.example'],
          a: ['192.0.2.10'],
          aaaa: ['2001:db8::10'],
          caa: [{ critical: 0, tag: 'issue', value: 'fixture-ca.example' }],
        },
      },
      http: {
        status: 'success',
        observedAt: OBSERVED_AT,
        finalUrl: 'https://checkpoint.example/login?secret=discard#fragment',
        response: { status: 200 },
      },
      tls: {
        status: 'partial',
        observedAt: OBSERVED_AT,
        protocol: 'TLSv1.3',
        certificate: {
          fingerprintSha256: 'a'.repeat(64),
          issuer: { name: 'Example CA' },
          publicKey: { fingerprintSha256: 'b'.repeat(64) },
          subjectAltNames: { dnsNames: ['checkpoint.example', '*.service.checkpoint.example'] },
          validTo: '2026-12-01T00:00:00.000Z',
        },
        limitations: ['The certificate chain was incomplete.'],
      },
    },
    networkContext: {
      contextVersion: 1,
      version: 1,
      status: 'success',
      observedAt: OBSERVED_AT,
      complete: true,
      truncated: false,
      limitations: ['The observed endpoint may be an edge.'],
      endpoint: { address: '192.0.2.10' },
      network: {
        handle: 'NET-EXAMPLE',
        name: 'Example Network',
        cidrs: ['192.0.2.0/24'],
      },
    },
    securityTxt: {
      securityTxtVersion: 1,
      state: 'present',
      observedAt: OBSERVED_AT,
      expiresAt: '2026-10-01T00:00:00.000Z',
      contacts: ['mailto:security@checkpoint.example'],
      limitations: ['Publication does not prove reachability.'],
    },
    diagnostics: {
      version: 8,
      rdap: { status: 'success' },
      whois: { status: 'partial' },
      availability: { status: 'complete' },
    },
    ...overrides,
  };
}

describe('case evidence checkpoints', () => {
  test('compares both complete address families and qualifies clipped or contradictory observations', () => {
    const facts = (tail: string, mirror: string, observedAt = OBSERVED_AT) => {
      const base = response();
      const records = { a: Array.from({ length: 16 }, (_, i) => '192.0.2.' + i),
        aaaa: Array.from({ length: 16 }, (_, i) => '2001:db8::' + (i === 15 ? tail : i)),
        mx: [{ priority: 15, exchange: 'mail.example.' }], caa: [{ tag: 'issue', value: 'x'.repeat(301) }] };
      const answer = { status: 'success', detail: 'records' };
      return buildLookupCheckpointFacts(response({ availability: { ...base.availability, domain: 'checkpoint.example',
        mxHosts: [mirror], dns: { source: 'dns', status: 'success', observedAt, records,
          diagnostics: { a: answer, aaaa: answer, mx: answer } } } }));
    };
    const before = facts('15', 'mail.example');
    const after = facts('16', 'old.example', new Date(Date.parse(OBSERVED_AT) + 1000).toISOString());
    const changes = compareCheckpointFacts(before, after);
    const first = before.find(row => row.field === 'dns.addresses')!;
    const legacy = { ...first, value: first.value!.split(' · ').slice(0, 20).join(' · '), truncated: null };
    assert.equal(compareCheckpointFacts([legacy], after).find(row => row.field === legacy.field)?.state, 'incomparable');
    assert.equal(changes.find(row => row.field === 'dns.addresses')?.state, 'changed');
    assert.equal(changes.find(row => row.field === 'dns.a')?.state, 'equal');
    assert.equal(changes.find(row => row.field === 'dns.aaaa')?.state, 'changed');
    assert.equal(before.find(row => row.field === 'dns.mx')?.value, 'mail.example');
    assert.equal(changes.find(row => row.field === 'dns.mx')?.state, 'incomparable');
    assert.equal(after.find(row => row.field === 'dns.caa')?.truncated, true);
  });
  test('compares complete page observations without pinning fallback negatives or discarding partial positives', () => {
    const later = '2026-07-30T01:00:00.000Z';
    const field = 'page.password_field';
    function facts(quality: 'complete' | 'partial' | 'unavailable' | 'unknown', password: boolean, at: string) {
      const base = response();
      return buildLookupCheckpointFacts(response({ availability: {
        ...base.availability, domain: 'checkpoint.example', hasPasswordField: password,
        websiteProbeStatus: quality === 'unavailable' ? 'responded' : 'fetched',
        webCollectionQuality: capturedWebCollectionQuality(quality, 'unknown'),
        http: { ...buildHttpObservation({ requestedUrl: 'https://checkpoint.example/', finalUrl: 'https://checkpoint.example/',
          response: new Response(null, { status: quality === 'unavailable' ? 403 : 200 }) }, {
          observedAt: at, bodyInspected: quality !== 'unavailable', capturedBodyBytes: quality === 'unavailable' ? 0 : 24,
        }), transportSecurity: 'https' },
      } }), { collectionDepth: 'deep' });
    }
    const before = facts('complete', true, OBSERVED_AT);
    const pins = normalizeCaseEvidencePins(checkpointPinInputs(before, [field], {
      checkpointId: 'page-checkpoint', transitionExpectations: { [field]: 'change' },
    }), OBSERVED_AT);
    assert.equal(pins.length, 1);
    const observedAbsence = facts('complete', false, later);
    const change = compareAcquisitionTransitionPins(pins, observedAbsence)[0];
    assert.equal(change?.after, 'Not observed');
    assert.equal(change?.transitionState, 'verified_change');
    for (const quality of ['partial', 'unavailable', 'unknown'] as const) {
      const incomplete = facts(quality, false, later);
      assert.deepEqual(checkpointPinInputs(incomplete, [field]), []);
      assert.equal(compareAcquisitionTransitionPins(pins, incomplete)[0]?.transitionState, 'indeterminate');
      assert.ok(checkpointPinInputs(incomplete, ['http.response_status']).length, 'HTTP evidence is independent');
    }
    const partialPositive = checkpointPinInputs(facts('partial', true, later), [field])[0];
    assert.equal(partialPositive?.value, 'Observed');
    assert.equal(partialPositive?.completeness, 'partial');
  });

  test('hostname changes do not become a changed or missing checkpoint at the original target', () => {
    const input = response({ availability: { ...response().availability, domain: 'checkpoint.example' } });
    const before = buildLookupCheckpointFacts(input, { collectionDepth: 'deep' });
    const pins = normalizeCaseEvidencePins(checkpointPinInputs(before, ['dns.spf', 'registration.registrar'], { checkpointId: 'scope-change' }), OBSERVED_AT);
    assert.equal(pins.length, 2);
    const same = compareCheckpointPins(pins, before);
    assert.ok(same.every(row => row.state === 'equal'));
    const changed = before.map(fact => fact.category === 'registration' ? fact : { ...fact, observationHostname: 'portal.checkpoint.example', value: null });
    const compared = compareCheckpointPins(pins, changed);
    assert.equal(compared.find(row => row.field === 'dns.spf')?.state, 'incomparable');
    assert.equal(compared.find(row => row.field === 'registration.registrar')?.state, 'equal');
  });
  test('keeps resolver nameservers separate from published registration nameservers', () => {
    const input = response({
      rdap: { fetchedAt: '2026-07-28T00:00:00.000Z', parsed: { domain: 'checkpoint.example', nameservers: ['ns.registry.example'] } },
    });
    const facts = buildLookupCheckpointFacts(input);
    const resolver = facts.find(fact => fact.field === 'dns.nameservers');
    const registry = facts.find(fact => fact.field === 'registration.nameservers');
    assert.ok(resolver);
    assert.ok(registry);
    assert.equal(resolver.source, 'DNS');
    assert.equal(resolver.value, 'ns1.checkpoint.example');
    assert.equal(resolver.observedAt, OBSERVED_AT);
    assert.equal(registry.source, 'Registry RDAP');
    assert.equal(registry.value, 'ns.registry.example');
    assert.equal(registry.observedAt, '2026-07-28T00:00:00.000Z');
    assert.ok(facts.length <= MAX_CHECKPOINT_FACTS);
  });

  test('a checkpoint cannot use a future source just because it is selected after collection', () => {
    const control = buildLookupCheckpointFacts(response({ generatedAt: OBSERVED_AT }));
    const selected = control.filter(fact => fact.value && fact.observedAt === OBSERVED_AT);
    assert.ok(selected.some(fact => fact.category === 'registration'));
    assert.ok(selected.some(fact => fact.category === 'dns'));
    for (const generatedAt of ['2026-07-29T00:59:59.999Z', 'invalid', null]) {
      const facts = buildLookupCheckpointFacts(response({ generatedAt }));
      for (const { field } of selected) {
        const fact = facts.find(item => item.field === field)!;
        assert.equal(fact.observedAt, null, field);
        assert.equal(fact.completeness, 'unknown', field);
        assert.deepEqual(checkpointPinInputs(facts, [field]), []);
      }
    }
  });

  test('requires the actual clock of every non-registration source before creating dated pins', () => {
    const input = response();
    const availability = input.availability as Record<string, unknown>;
    for (const family of ['dns', 'http', 'tls']) {
      Reflect.deleteProperty(availability[family] as object, 'observedAt');
    }
    Reflect.deleteProperty(input.networkContext as object, 'observedAt');
    Reflect.deleteProperty(input.securityTxt as object, 'observedAt');
    const facts = buildLookupCheckpointFacts(input).filter(fact => fact.category !== 'registration');
    assert.ok(facts.some(fact => fact.value !== null));
    for (const fact of facts) {
      assert.equal(fact.observedAt, null, fact.field);
      assert.equal(fact.completeness, 'unknown', fact.field);
      assert.match(fact.limitations.join(' '), /source observation time is unavailable/u);
    }
    for (const fact of facts) assert.deepEqual(checkpointPinInputs(facts, [fact.field]), []);
  });

  test('registration fallback keeps the selected publisher health and observation time', () => {
    const before = buildLookupCheckpointFacts(response(), { collectionDepth: 'deep' });
    const later = '2026-07-30T01:00:00.000Z';
    const whoisTime = '2026-07-29T12:00:00.000Z';
    const changed = response({
      rdap: { fetchedAt: later, parsed: { domain: 'checkpoint.example', statuses: ['active'] } },
      whois: { parsed: { domainName: 'checkpoint.example', registrar: 'Another registrar' }, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial', queriedAt: whoisTime } },
    });
    const facts = buildLookupCheckpointFacts(changed, { collectionDepth: 'deep' });
    const registrar = facts.find((fact) => fact.field === 'registration.registrar');
    assert.ok(registrar);
    assert.equal(registrar.source, 'WHOIS');
    assert.equal(registrar.sourceState, 'partial');
    assert.equal(registrar.completeness, 'partial');
    assert.equal(registrar.observedAt, whoisTime);
    assert.equal(facts.find((fact) => fact.field === 'registration.statuses')?.source, 'Registry RDAP');
    assert.equal(facts.find((fact) => fact.field === 'registration.statuses')?.observedAt, later);
    const pins = normalizeCaseEvidencePins(checkpointPinInputs(before, ['registration.registrar'], { transitionExpectations: { 'registration.registrar': 'change' } }), OBSERVED_AT);
    assert.equal(pins.length, 1);
    assert.equal(compareCheckpointPins(pins, facts)[0]?.state, 'incomparable');
    assert.equal(compareAcquisitionTransitionPins(pins, facts)[0]?.transitionState, 'indeterminate');
    const sameSource = buildLookupCheckpointFacts(response({ rdap: { fetchedAt: later, parsed: { domain: 'checkpoint.example', registrar: { name: 'Another registrar' } } } }), { collectionDepth: 'deep' });
    assert.equal(compareAcquisitionTransitionPins(pins, sameSource)[0]?.transitionState, 'verified_change');
  });

  test('published nameservers compare as names, whichever form or writer recorded them', async () => {
    const LATER = '2026-07-30T01:00:00.000Z', FIELD = 'registration.nameservers';
    const pair = ['ns1.example.test', 'ns2.example.test'], respelled = ['NS2.EXAMPLE.TEST.', 'ns1.example.test.', 'NS1.example.test'];
    const lookup = (nameservers: string[], observedAt: string, publication: object = {}, resolver = 'ns1.checkpoint.example') => {
      const base = response();
      return response({ rdap: { upstreamStatus: 200, fetchedAt: observedAt, parsed: { domain: 'checkpoint.example', nameservers, ...publication } },
        diagnostics: { rdap: { status: 'success', fetchedAt: observedAt }, whois: { status: 'skipped' } },
        availability: { ...base.availability, dns: { status: 'success', observedAt, records: { ns: [resolver] } } } });
    };
    const live = (collectionDepth: 'deep' | 'fast' | 'unknown', ...input: Parameters<typeof lookup>) => buildLookupCheckpointFacts(lookup(...input), { collectionDepth });
    const saved = async (...input: Parameters<typeof lookup>) => buildLookupReplayCheckpointFacts(await parseLookupEvidenceReplay(
      JSON.stringify(buildLookupEvidence(lookup(...input), { generatedAt: LATER })), { includePublishedNameservers: true }));
    type Facts = ReturnType<typeof live>;
    const pins = (facts: Facts, value?: string) => normalizeCaseEvidencePins(checkpointPinInputs(facts, [FIELD], { checkpointId: 'names', transitionExpectations: { [FIELD]: 'preserve' } })
      .map(pin => ({ ...pin, ...(value === undefined ? {} : { value }) })), OBSERVED_AT);
    const compare = (before: Facts, after: Facts) => [compareCheckpointFacts(before, after).find(row => row.field === FIELD)?.state,
      compareCheckpointPins(pins(before), after)[0]?.state, compareAcquisitionTransitionPins(pins(before), after)[0]?.transitionState];
    const equal = ['equal', 'equal', 'verified_preserved'], changed = ['changed', 'changed', 'unexpected_change'], neither = ['incomparable', 'incomparable', 'indeterminate'];

    const before = live('deep', pair, OBSERVED_AT);
    assert.deepEqual(compare(before, live('deep', respelled, LATER)), equal);
    for (const names of [['ns1.example.test'], ['ns1.example.test', 'ns3.example.test'], [...pair, 'ns3.example.test']]) {
      assert.deepEqual(compare(before, live('deep', names, LATER)), changed, names.join());
    }
    // A set that is malformed, cut short, or collected at another depth or from another schema is never taken as the same one.
    for (const after of [live('deep', [...respelled, 'not a name'], LATER), live('deep', respelled, LATER, { nameserversTruncated: true }), live('fast', respelled, LATER),
      live('deep', respelled, LATER).map(fact => ({ ...fact, sourceSchema: { ...fact.sourceSchema, version: fact.sourceSchema.version - 1 } }))]) {
      assert.deepEqual(compare(before, after), neither);
    }
    assert.equal(compareCheckpointFacts(before, live('deep', ['ns3.example.test'], OBSERVED_AT)).find(row => row.field === FIELD)?.state, 'incomparable');

    // The current result and a saved export of the same capture hold the same set.
    const earlier = { live: live('unknown', pair, OBSERVED_AT), saved: await saved(pair, OBSERVED_AT) };
    const later = { live: live('unknown', respelled, LATER), saved: await saved(respelled, LATER) };
    const moved = { live: live('unknown', ['ns3.example.test', 'ns4.example.test'], LATER), saved: await saved(['ns3.example.test', 'ns4.example.test'], LATER) };
    for (const from of ['live', 'saved'] as const) for (const to of ['live', 'saved'] as const) {
      assert.deepEqual(compare(earlier[from], later[to]), equal, `${from} ${to}`);
      assert.deepEqual(compare(earlier[from], moved[to]), changed, `${from} ${to}`);
    }
    // Earlier pins hold either writer's text. Anything else in the list leaves the comparison open.
    for (const [value, state] of [['NS1.example.test. · ns2.example.test', 'equal'], ['ns2.example.test, NS1.example.test', 'equal'], ['ns1.example.test, ns3.example.test', 'changed'],
      ['ns1.example.test, ns2.example.test +2 more', 'incomparable'], ['ns1.example.test ns2.example.test', 'incomparable']] as const) {
      assert.equal(compareCheckpointPins(pins(before, value), live('deep', respelled, LATER))[0]?.state, state, value);
    }
    // The resolver's nameservers are a separate observation with their own result.
    const resolver = compareCheckpointFacts(before, live('deep', respelled, LATER, {}, 'ns9.checkpoint.example'));
    assert.deepEqual(['dns.nameservers', FIELD].map(field => resolver.find(row => row.field === field)?.state), ['changed', 'equal']);
  });

  describe('registration publications must identify the Lookup registration domain', () => {
    const LATER = '2026-07-30T01:00:00.000Z';
    const FIELDS = ['registrar', 'statuses', 'created', 'updated', 'expires', 'nameservers'].map((field) => `registration.${field}`);
    const unidentified = (source: string) => new RegExp(`${source} publication does not identify`, 'u');
    const lifecycle = { createdDateIso: '2025-01-01T00:00:00.000Z', updatedDateIso: '2026-01-01T00:00:00.000Z', expiryDateIso: '2030-01-01T00:00:00.000Z' };
    const publication = { statuses: ['active'], nameservers: ['ns1.checkpoint.example'], lifecycle, ...lifecycle };
    const rdap = (domain?: string, extra: object = {}) => ({ fetchedAt: LATER, parsed: { ...publication, registrar: { name: 'RDAP registrar' }, ...(domain === undefined ? {} : { domain }), ...extra } });
    const whois = (domainName?: string, extra: object = {}) => ({ chain: [], parsed: { ...publication, registrar: 'WHOIS registrar', ...(domainName === undefined ? {} : { domainName }), ...extra } });
    const diagnostics = (rdapStatus = 'success', whoisStatus = 'complete') => ({ rdap: { status: rdapStatus }, whois: { status: whoisStatus, queriedAt: LATER } });
    const project = (overrides: Partial<LookupHttpResponse>) => buildLookupCheckpointFacts(response({ diagnostics: diagnostics(), ...overrides }), { collectionDepth: 'deep' });
    const registration = (facts: ReturnType<typeof project>) => facts.filter((fact) => fact.category === 'registration');
    const pinned = (facts: ReturnType<typeof project>) => normalizeCaseEvidencePins(checkpointPinInputs(facts, FIELDS, { checkpointId: 'registration',
      transitionExpectations: Object.fromEntries(FIELDS.map((field) => [field, 'change' as const])) }), OBSERVED_AT);
    const only = {
      RDAP: (name?: string, extra?: object) => project({ rdap: rdap(name, extra), whois: { parsed: {}, chain: [] }, diagnostics: diagnostics('success', 'skipped') }),
      WHOIS: (name?: string, extra?: object) => project({ rdap: { parsed: {} }, whois: whois(name, extra), diagnostics: diagnostics('error') }),
    };

    test('values for another or an unnamed domain are never pinned, compared or reported as absent', () => {
      for (const source of ['RDAP', 'WHOIS'] as const) {
        const matching = only[source]('checkpoint.example');
        assert.deepEqual(checkpointPinInputs(matching, FIELDS).map((pin) => pin.field), FIELDS);
        for (const name of ['CHECKPOINT.EXAMPLE', 'checkpoint.example.']) assert.deepEqual(only[source](name), matching, `${source} ${name}`);
        const earlier = pinned(matching).map((pin) => ({ ...pin, observedAt: OBSERVED_AT }));
        // Older pins may not record a hostname.
        const unscoped = earlier.map(({ observationHostname: _hostname, ...pin }) => pin);
        for (const name of ['other.example', 'www.checkpoint.example', 'example', '', undefined]) {
          // The same holds for fields the publication leaves out.
          for (const extra of [{}, { registrar: undefined, nameservers: undefined }]) {
            const facts = only[source](name, extra);
            const label = `${source} ${name}`;
            assert.deepEqual(checkpointPinInputs(facts, FIELDS), [], label);
            assert.doesNotMatch(JSON.stringify(registration(facts)), /RDAP registrar|WHOIS registrar|ns1\.|2030-01-01/u);
            for (const fact of registration(facts)) {
              assert.match(fact.limitations.join(' '), unidentified(source), label);
              assert.notEqual(fact.completeness, 'complete');
              assert.equal(fact.observedAt, LATER, 'the source keeps its own measured time');
            }
            for (const pins of [earlier, unscoped]) {
              const compared = compareCheckpointPins(pins, facts);
              assert.deepEqual([...new Set(compared.map((row) => row.state))], ['incomparable'], label);
              assert.ok(compared.every((row) => row.after === null && unidentified(source).test(row.limitations[0]!)), label);
              assert.ok(compareAcquisitionTransitionPins(pins, facts).every((row) => row.transitionState === 'indeterminate'), label);
            }
            const refreshed = compareCheckpointFacts(registration(facts), registration(matching));
            assert.ok(refreshed.every((row) => row.state === 'incomparable' && row.before !== 'Not recorded' && unidentified(source).test(row.limitations[0]!)), label);
            assert.deepEqual(facts.filter((fact) => fact.category !== 'registration'), matching.filter((fact) => fact.category !== 'registration'));
          }
        }
      }
    });

    test('a matching source is used under its own name when the other does not identify the domain', () => {
      const pick = (facts: ReturnType<typeof project>, field = 'registration.registrar') => facts.find((fact) => fact.field === field)!;
      const fallback = project({ rdap: rdap('other.example'), whois: whois('checkpoint.example') });
      assert.deepEqual([...new Set(registration(fallback).map((fact) => fact.source))], ['WHOIS']);
      assert.equal(pick(fallback).value, 'WHOIS registrar');
      assert.equal(pick(fallback).completeness, 'complete');
      assert.match(pick(fallback).limitations.join(' '), unidentified('RDAP'));
      const preferred = project({ rdap: rdap('checkpoint.example'), whois: whois('other.example') });
      assert.deepEqual([pick(preferred).source, pick(preferred).value], ['Registry RDAP', 'RDAP registrar']);
      assert.doesNotMatch(pick(preferred).limitations.join(' '), /does not identify/u);
      // A field only the unidentified source publishes is withheld, not shown as missing from the matching one.
      const mixed = project({ rdap: rdap('checkpoint.example', { registrar: undefined }), whois: whois(undefined) });
      assert.equal(pick(mixed).value, null);
      assert.match(pick(mixed).limitations.join(' '), unidentified('WHOIS'));
      assert.equal(pick(mixed, 'registration.statuses').source, 'Registry RDAP');
      assert.equal(pick(mixed, 'registration.statuses').value, 'active');
      assert.equal(compareCheckpointPins(pinned(preferred), mixed).find((row) => row.field === 'registration.registrar')?.state, 'incomparable');
      // Partial WHOIS can still supply a dated value, but only when it names this domain.
      for (const [name, count] of [['checkpoint.example', 1], ['other.example', 0], [undefined, 0]] as const) {
        const partial = project({ rdap: rdap('checkpoint.example', { registrar: undefined }), whois: whois(name), diagnostics: diagnostics('success', 'partial') });
        assert.equal(pick(partial).completeness, 'partial');
        assert.equal(checkpointPinInputs(partial, ['registration.registrar']).length, count, String(name));
      }
    });

    test('an admitted registration domain is read in its canonical form, and a child name is never read as its parent', () => {
      for (const id of ['RDAP', 'WHOIS'] as const) {
        const rooted = (registrableDomain: string, name?: string) => project({ registrableDomain, ...(id === 'RDAP'
          ? { rdap: rdap(name), whois: { parsed: {}, chain: [] }, diagnostics: diagnostics('success', 'skipped') }
          : { rdap: { parsed: {} }, whois: whois(name), diagnostics: diagnostics('error') }) });
        const canonical = registration(rooted('checkpoint.example', 'checkpoint.example'));
        assert.ok(canonical.every((fact) => fact.value !== null && fact.observationHostname === 'checkpoint.example'));
        for (const root of ['CHECKPOINT.EXAMPLE', 'checkpoint.example.', 'CHECKPOINT.EXAMPLE.']) {
          assert.deepEqual(registration(rooted(root, 'checkpoint.example')), canonical, `${id} ${root}`);
          for (const name of ['www.checkpoint.example', 'other.example', undefined]) assert.deepEqual(checkpointPinInputs(rooted(root, name), FIELDS), [], `${id} ${root} ${name}`);
        }
        // Internationalised names are matched in their ASCII form only.
        const idn = registration(rooted('xn--bcher-kva.example', 'XN--BCHER-KVA.EXAMPLE.'));
        assert.ok(idn.every((fact) => fact.value !== null && fact.observationHostname === 'xn--bcher-kva.example'), id);
        assert.deepEqual(checkpointPinInputs(rooted('xn--bcher-kva.example', 'bücher.example'), FIELDS), [], id);
        // Without an admitted root there is no scope to pin under, even when the names agree.
        for (const root of ['www.checkpoint.example', 'https://checkpoint.example']) {
          for (const name of [root, 'checkpoint.example']) assert.deepEqual(checkpointPinInputs(rooted(root, name), FIELDS), [], `${id} ${root} ${name}`);
        }
      }
    });

    test('service hosts keep their parent registration scope, and explicit negative or failed answers keep their meaning', () => {
      const pins = pinned(only.RDAP('checkpoint.example'));
      const service = project({ rdap: rdap('checkpoint.example'), inputHostname: 'portal.checkpoint.example', isSubdomain: true });
      assert.ok(registration(service).every((fact) => fact.value !== null && fact.observationHostname === 'checkpoint.example'));
      const answers: [Partial<LookupHttpResponse>, string][] = [
        [{ rdap: { parsed: {} }, whois: { parsed: { registrationStatus: 'not_found', notFound: true }, chain: [] }, diagnostics: diagnostics('not_found') }, 'missing'],
        [{ rdap: { parsed: {} }, whois: { parsed: {}, chain: [] }, diagnostics: diagnostics('not_found', 'skipped') }, 'missing'],
        [{ rdap: { parsed: {} }, whois: { parsed: {}, chain: [] }, diagnostics: diagnostics('error', 'skipped') }, 'unavailable'],
        [{ rdap: rdap('checkpoint.example', { registrar: undefined }), whois: { parsed: {}, chain: [] } }, 'missing'],
      ];
      for (const [overrides, state] of answers) {
        assert.equal(compareCheckpointPins(pins, project(overrides)).find((row) => row.field === 'registration.registrar')?.state, state);
      }
    });
  });

  test('an unknown registration observation time cannot be replaced with checkpoint creation time', () => {
    const facts = buildLookupCheckpointFacts(response({ rdap: { parsed: { domain: 'checkpoint.example', registrar: { name: 'Undated registrar' } } } }));
    const registrar = facts.find((fact) => fact.field === 'registration.registrar');
    assert.ok(registrar);
    assert.equal(registrar.value, 'Undated registrar');
    assert.equal(registrar.observedAt, null);
    assert.equal(registrar.completeness, 'unknown');
    assert.match(registrar.limitations.join(' '), /observation time is unavailable/u);
    assert.deepEqual(checkpointPinInputs(facts, ['registration.registrar']), []);
  });

  test('projects bounded normalized facts from every supported evidence family', () => {
    const ordinary = response();
    const source = response({
      availability: {
        ...ordinary.availability,
        pageTitle: 'Checkpoint\u009b\u202e page\u00ad',
      },
    });
    const facts = buildLookupCheckpointFacts(source, {
      collectionDepth: 'deep',
    });
    const byField = new Map(facts.map((fact) => [fact.field, fact]));

    assert.equal(byField.get('registration.registrar')?.value, 'Example Registrar');
    assert.equal(byField.get('dns.addresses')?.value, '192.0.2.10 · 2001:db8::10');
    assert.equal(byField.get('dns.caa')?.value, '0 issue fixture-ca.example');
    assert.equal(byField.get('tls.protocol')?.value, 'TLSv1.3');
    assert.equal(byField.get('tls.certificate_sha256')?.value, 'a'.repeat(64));
    assert.equal(byField.get('tls.spki_sha256')?.value, 'b'.repeat(64));
    assert.equal(byField.get('tls.san_dns_names')?.value, '*.service.checkpoint.example · checkpoint.example');
    assert.equal(byField.get('network.cidrs')?.value, '192.0.2.0/24');
    assert.equal(byField.get('http.final_origin')?.value, 'https://checkpoint.example');
    assert.equal(byField.get('page.password_field')?.value, 'Observed');
    assert.equal(byField.get('page.external_form_action')?.value, 'Observed');
    assert.equal(byField.get('page.phishing_language')?.value, 'Account access language observed');
    assert.equal(byField.get('page.title')?.value, 'Checkpoint page');
    assert.equal(byField.get('tls.protocol')?.completeness, 'partial');
    assert.equal(byField.get('tls.valid_to')?.value, '2026-12-01T00:00:00.000Z');
    assert.equal(byField.get('disclosure.security_txt_expires')?.value, '2026-10-01T00:00:00.000Z');
    assert.equal(byField.get('disclosure.security_txt_contacts')?.value, 'mailto:security@checkpoint.example');
    assert.equal(byField.get('registration.registrar')?.sourceSchema.version, LOOKUP_EVIDENCE_SCHEMA_VERSION);
    assert.equal(JSON.stringify(facts).includes('secret=discard'), false);
  });

  test('maps historical replay facts without inventing source timestamps or scan depth', () => {
    const replay = {
      version: 1,
      schemaVersion: 26,
      digestSha256: 'a'.repeat(64),
      digestVerified: true,
      exportedAt: OBSERVED_AT,
      generatorVersion: '1.47.4',
      target: 'login.example.test',
      caseDomain: 'example.test',
      targetType: 'domain',
      availability: 'registered',
      confidence: 'high',
      sources: [
        { id: 'rdap', label: 'Registry RDAP', state: 'success', complete: true, observedAt: OBSERVED_AT, limitations: [] },
        { id: 'http', label: 'HTTP', state: 'partial', complete: false, observedAt: null, limitations: ['Observation time unavailable.'] },
      ],
      facts: [
        { id: 'registration.registrar', label: 'Registrar', value: 'Example Registrar', sourceId: 'rdap', source: 'Registry RDAP', sourceState: 'success', sourceComplete: true },
        { id: 'website.final-url', label: 'Final website URL', value: 'https://login.example.test/path?private=yes', sourceId: 'http', source: 'HTTP', sourceState: 'partial', sourceComplete: false },
      ],
      contradictions: [],
      unknowns: [],
      recommendedSteps: [],
      pagePublicationMetadata: null,
      httpDeliveryMetadata: null,
      graph: buildLookupAssetGraph({ target: 'login.example.test' }),
      limitations: [],
    } as LookupEvidenceReplay;
    const facts = buildLookupReplayCheckpointFacts(replay);

    assert.equal(facts.length, 1);
    assert.equal(facts[0]?.field, 'registration.registrar');
    assert.equal(facts[0]?.collectionDepth, 'unknown');
    assert.equal(facts[0]?.observedAt, OBSERVED_AT);
    assert.equal(facts[0]?.sourceSchema.version, 26);
    assert.equal(JSON.stringify(facts).includes('private=yes'), false);
  });

  test('creates pins only for explicit observed selections with one checkpoint identity', () => {
    const facts = buildLookupCheckpointFacts(response(), {
      collectionDepth: 'deep',
    });
    const inputs = checkpointPinInputs(facts, [
      'registration.registrar',
      'tls.protocol',
      'unknown.field',
    ], { checkpointId: 'checkpoint-one' });
    const pins = normalizeCaseEvidencePins(inputs.map((item, index) => ({
      ...item,
      id: `pin-${index}`,
      createdAt: OBSERVED_AT,
    })), OBSERVED_AT);

    assert.equal(pins.length, 2);
    assert.ok(pins.every((pin) => pin.checkpointId === 'checkpoint-one'));
    assert.ok(pins.every((pin) => pin.collectionDepth === 'deep'));
    assert.ok(pins.every((pin) => pin.sourceSchema?.schema === 'whoisleuth.lookup-evidence'));
  });

  test('keeps equal, changed, missing, unavailable, conflicting, and not-recorded distinct', () => {
    const sourceFacts = buildLookupCheckpointFacts(response(), {
      collectionDepth: 'deep',
    });
    const selected = [
      'registration.registrar',
      'dns.spf',
      'dns.dmarc',
      'tls.protocol',
      'network.cidrs',
      'http.final_origin',
    ];
    const pins = normalizeCaseEvidencePins(checkpointPinInputs(sourceFacts, selected, {
      checkpointId: 'checkpoint-two',
    }).map((item, index) => ({
      ...item,
      id: `pin-${index}`,
      createdAt: OBSERVED_AT,
    })), OBSERVED_AT);
    const current = sourceFacts
      .filter((fact) => fact.field !== 'http.final_origin')
      .map((fact) => {
        if (fact.field === 'dns.spf') return { ...fact, value: 'Not observed' };
        if (fact.field === 'dns.dmarc') return { ...fact, value: null };
        if (fact.field === 'tls.protocol') return { ...fact, sourceState: 'unavailable', value: null };
        if (fact.field === 'network.cidrs') return { ...fact, sourceState: 'conflicting', value: '198.51.100.0/24' };
        return fact;
      });
    const states = Object.fromEntries(compareCheckpointPins(pins, current).map((item) => [item.field, item.state]));

    assert.equal(states['registration.registrar'], 'equal');
    assert.equal(states['dns.spf'], 'changed');
    assert.equal(states['dns.dmarc'], 'missing');
    assert.equal(states['tls.protocol'], 'unavailable');
    assert.equal(states['network.cidrs'], 'conflicting');
    assert.equal(states['http.final_origin'], 'not_recorded');
  });

  test('does not offer domain checkpoints for IP or ASN lookups', () => {
    assert.deepEqual(buildLookupCheckpointFacts(response({ type: 'ipv4', query: '192.0.2.10' })), []);
    assert.deepEqual(buildLookupCheckpointFacts(response({ type: 'asn', query: 'AS64496' })), []);
  });

  test('verifies declared acquisition transition expectations without treating unavailable data as a change', () => {
    const sourceFacts = buildLookupCheckpointFacts(response(), {
      collectionDepth: 'deep',
    });
    const inputs = checkpointPinInputs(sourceFacts, [
      'dns.nameservers',
      'dns.mx',
      'tls.protocol',
      'http.final_origin',
    ], {
      checkpointId: 'transition-one',
      transitionExpectations: {
        'dns.nameservers': 'preserve',
        'dns.mx': 'change',
        'tls.protocol': 'review',
        'http.final_origin': 'preserve',
      },
    });
    const pins = normalizeCaseEvidencePins(inputs.map((item, index) => ({
      ...item,
      id: `transition-pin-${index}`,
      createdAt: OBSERVED_AT,
    })), OBSERVED_AT);
    const current = sourceFacts.map((fact) => {
      const later = { ...fact, observedAt: '2026-07-30T01:00:00.000Z' };
      if (fact.field === 'dns.mx') return { ...later, value: 'mx.changed.example' };
      if (fact.field === 'http.final_origin') return { ...fact, sourceState: 'unavailable', value: null };
      return later;
    });
    const states = Object.fromEntries(compareAcquisitionTransitionPins(pins, current)
      .map((item) => [item.field, item.transitionState]));

    assert.equal(states['dns.nameservers'], 'verified_preserved');
    assert.equal(states['dns.mx'], 'verified_change');
    assert.equal(states['tls.protocol'], 'manual_review');
    assert.equal(states['http.final_origin'], 'indeterminate');
    assert.ok(pins.every((pin) => pin.transitionExpectation !== null));
  });

  test('transition verification requires a valid strictly later source observation for equal and changed values', () => {
    const fact = buildLookupCheckpointFacts(response(), { collectionDepth: 'deep' }).find(item => item.field === 'dns.nameservers');
    assert.ok(fact);
    for (const expectation of ['preserve', 'change'] as const) {
      const pins = normalizeCaseEvidencePins(checkpointPinInputs([fact], [fact.field], {
        transitionExpectations: { [fact.field]: expectation },
      }), OBSERVED_AT);
      for (const observedAt of [OBSERVED_AT, '2026-07-28T01:00:00.000Z', null, 'not-a-time']) {
        for (const value of [fact.value, 'ns.changed.example']) {
          const result: AcquisitionTransitionComparison | undefined = compareAcquisitionTransitionPins(pins, [{ ...fact, observedAt, value }])[0];
          assert.equal(result?.transitionState, 'indeterminate');
          assert.match(result?.limitations.join(' ') ?? '', /strictly later/u);
        }
      }
      const undated = compareAcquisitionTransitionPins(pins.map(pin => ({ ...pin, observedAt: null })), [{ ...fact, observedAt: '2026-07-30T01:00:00.000Z' }]);
      assert.equal(undated[0]?.transitionState, 'indeterminate');
    }
    const pins = normalizeCaseEvidencePins(checkpointPinInputs([fact], [fact.field]), OBSERVED_AT);
    assert.equal(compareCheckpointPins(pins, [fact])[0]?.state, 'equal', 'same-observation value comparison remains available');
  });

  test('keeps matching partial or differently scoped transition evidence indeterminate', () => {
    const sourceFacts = buildLookupCheckpointFacts(response(), {
      collectionDepth: 'deep',
    });
    const nameservers = sourceFacts.find((fact) => fact.field === 'dns.nameservers');
    assert.ok(nameservers);
    const partialFact = { ...nameservers, completeness: 'partial' as const, truncated: true };
    const inputs = checkpointPinInputs([partialFact], ['dns.nameservers'], {
      checkpointId: 'partial-transition',
      transitionExpectations: { 'dns.nameservers': 'preserve' },
    });
    const pins = normalizeCaseEvidencePins(inputs.map((item) => ({
      ...item,
      id: 'partial-transition-pin',
      createdAt: OBSERVED_AT,
    })), OBSERVED_AT);

    const partial = compareAcquisitionTransitionPins(pins, [partialFact]);
    assert.equal(partial[0]?.state, 'incomparable');
    assert.equal(partial[0]?.transitionState, 'indeterminate');
    assert.match(partial[0]?.limitations.join(' ') ?? '', /complete untruncated evidence/u);

    const otherDepth = compareAcquisitionTransitionPins(pins.map((pin) => ({
      ...pin,
      completeness: 'complete',
      truncated: false,
    })), [{ ...nameservers, collectionDepth: 'fast' }]);
    assert.equal(otherDepth[0]?.state, 'incomparable');
    assert.equal(otherDepth[0]?.transitionState, 'indeterminate');
  });

  test('evaluates each transition against its own pin when checkpoints share a field', () => {
    const fact = buildLookupCheckpointFacts(response(), { collectionDepth: 'deep' }).find(item => item.field === 'dns.nameservers');
    assert.ok(fact);
    const inputs = checkpointPinInputs([fact], [fact.field], { transitionExpectations: { [fact.field]: 'preserve' } });
    const pins = normalizeCaseEvidencePins([
      { ...inputs[0], id: 'earlier-pin', value: 'ns.earlier.example' },
      { ...inputs[0], id: 'later-pin', value: fact.value },
    ], OBSERVED_AT);
    const comparisons = compareAcquisitionTransitionPins(pins, [{ ...fact, observedAt: '2026-07-30T01:00:00.000Z' }]);
    assert.equal(comparisons.length, 2);
    assert.deepEqual(comparisons.map(item => [item.before, item.transitionState]), [
      ['ns.earlier.example', 'unexpected_change'], [fact.value, 'verified_preserved'],
    ]);
  });
});
