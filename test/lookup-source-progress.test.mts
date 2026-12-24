import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { normalizeLookupSourceSettlement } from '../lib/lookup-source-progress.mts';
import { LOOKUP_SOURCE_LABELS } from '../frontend/src/lib/analysis/lookup-source-labels.ts';
import {
  createThreatIntelligenceResult,
  defineThreatIntelligenceProvider,
} from '../lib/threat-intelligence-contract.mts';
import { THREAT_INTELLIGENCE_RESULT_STATES } from '../lib/threat-intelligence-types.mts';

const PROVIDER = defineThreatIntelligenceProvider({
  id: 'fixture_feed',
  label: 'Fixture feed',
  capabilities: ['domain_lookup'],
  targets: { domain: 'registrable_domain' },
  interaction: 'lookup_only',
  terms: {
    reviewedAt: '2026-07-15T00:00:00Z',
    termsUrl: 'https://provider.invalid/terms',
    privacyUrl: 'https://provider.invalid/privacy',
    commercialUse: 'allowed',
    attribution: 'required',
    caching: 'bounded',
    queryRetention: 'limited',
    redistribution: 'restricted',
  },
  limits: {
    timeoutMs: 5_000,
    maxResponseBytes: 256 * 1024,
    cacheTtlMs: 60_000,
    concurrency: 2,
    dailyRequests: 100,
    monthlyRequests: 1_000,
  },
});

const FINDING = Object.freeze({
  id: 'fixture-1',
  category: 'phishing',
  severity: 'high',
  confidence: 'medium',
  providerVerdict: 'listed',
  detail: 'Provider-published fixture observation.',
  firstObservedAt: '2026-07-10T00:00:00Z',
  lastObservedAt: '2026-07-14T00:00:00Z',
  referenceUrl: 'https://provider.invalid/record/fixture-1',
  tags: ['fixture'],
});

describe('Lookup source progress settlements', () => {
  test('distinguishes unsupported RDAP from an explicitly disabled request', () => {
    const unsupported = normalizeLookupSourceSettlement('rdap', 'fulfilled', null);
    assert.equal(unsupported.state, 'unsupported');
    assert.equal(unsupported.complete, false);
    assert.match(unsupported.fragment.limitation ?? '', /not a failed lookup or an absence finding/u);
    const disabled = normalizeLookupSourceSettlement('rdap', 'fulfilled', null, undefined, false);
    assert.equal(disabled.state, 'skipped');
    assert.equal(disabled.complete, false);
  });
  test('labels preserve source authority and distinguish archived intelligence from current collection', () => {
    assert.match(LOOKUP_SOURCE_LABELS.rdap, /registry/iu);
    assert.match(LOOKUP_SOURCE_LABELS.registrar_rdap, /registrar/iu);
    assert.notEqual(LOOKUP_SOURCE_LABELS.rdap, LOOKUP_SOURCE_LABELS.registrar_rdap);
    assert.match(LOOKUP_SOURCE_LABELS.external_intelligence, /archived/iu);
    assert.equal(Object.isFrozen(LOOKUP_SOURCE_LABELS), true);
    for (const label of Object.values(LOOKUP_SOURCE_LABELS)) {
      assert.equal(label, label.trim());
      assert.ok(label.length > 0);
    }
  });

  test('never turns malformed, incomplete or unsupported source responses into successful progress', () => {
    const fetchedAt = '2026-01-01T00:00:00.000Z';
    const rows = [
      ['rdap', { upstreamStatus: 200 }, 'error', false],
      ['rdap', { upstreamStatus: 200, fetchedAt, parsed: { domain: 'example.test', serverTruncated: true } }, 'partial', true],
      ['rdap', { upstreamStatus: 200, fetchedAt, parsed: { domain: 'example.test', entitiesTruncated: true } }, 'partial', true],
      ['rdap', { upstreamStatus: 404, fetchedAt }, 'not_found', false],
      ['rdap', { upstreamStatus: 404 }, 'partial', false],
      ['rdap', { upstreamStatus: 200, parsed: { domain: 'example.test' } }, 'partial', false],
      ['whois', [], 'error', false],
      ['whois', [{ server: 'whois.iana.org', error: 'Fixture failure' }], 'error', false],
      ['whois', [{ server: 'whois.iana.org', response: 'refer: whois.nic.test' }, { server: 'whois.nic.test', error: 'Fixture failure' }], 'partial', false],
      ['whois', [{ server: 'whois.iana.org', response: 'No referral' }], 'partial', false],
      ['whois', [{ server: 'registry capability policy', queryProfile: 'not-issued', status: 'unsupported' }], 'unsupported', false],
      ['whois', [{ server: 'registry capability policy', queryProfile: 'not-issued', status: 'skipped' }], 'skipped', false],
      ['domain_evidence', { state: 'unknown' }, 'partial', false],
      ['registrar_rdap', {}, 'error', false],
      ['registrar_rdap', { status: 'not_found', upstreamStatus: 404 }, 'partial', false],
      ['registrar_rdap', { status: 'success', fetchedAt, parsed: { eventsTruncated: true } }, 'partial', true],
      ['network_context', { status: 'success', complete: false }, 'partial', false],
      ['security_txt', { status: 'unsupported' }, 'unsupported', false],
      ['reverse_dns', { status: 'skipped' }, 'skipped', false],
    ] as const;
    for (const [source, value, state, truncated] of rows) {
      const result = normalizeLookupSourceSettlement(source, 'fulfilled', value);
      assert.equal(result.state, state); assert.equal(result.truncated, truncated);
      assert.equal(result.complete, state === 'not_found');
      if (source === 'whois' && state === 'skipped') {
        assert.match(result.fragment.limitation ?? '', /not queried.*excluded by an access policy/u);
      }
      assert.doesNotMatch(JSON.stringify(result.fragment), /example\.test|Fixture failure|refer:/u);
    }
  });
  test('preserves every canonical optional-intelligence state and nested observation quality', () => {
    const sources = [
      'external_intelligence',
      'malware_host_intelligence',
      'malware_ioc_intelligence',
    ] as const;
    for (const source of sources) {
      for (const requestedState of THREAT_INTELLIGENCE_RESULT_STATES) {
        const result = createThreatIntelligenceResult(PROVIDER, { type: 'domain', value: 'example.test' }, {
          state: requestedState,
          ...(requestedState === 'success' || requestedState === 'partial' ? { findings: [FINDING] } : {}),
          ...(requestedState === 'partial' ? { truncated: true } : {}),
        }, '2026-07-15T01:02:03Z');
        const settlement = normalizeLookupSourceSettlement(source, 'fulfilled', result);
        assert.equal(settlement.state, result.state, `${source} ${requestedState} state`);
        assert.equal(settlement.complete, result.observation.complete, `${source} ${requestedState} complete`);
        assert.equal(settlement.truncated, result.observation.truncated, `${source} ${requestedState} truncated`);
        assert.deepEqual(Object.keys(settlement.fragment).sort(), [
          ...(Object.hasOwn(settlement.fragment, 'limitation') ? ['limitation'] : []),
          'status',
        ]);
        assert.doesNotMatch(JSON.stringify(settlement.fragment), /fixture_feed|example\.test|fixture-1/u);
      }
    }
  });

  test('fails closed when an optional-intelligence result lacks its canonical envelope state', () => {
    const settlement = normalizeLookupSourceSettlement('external_intelligence', 'fulfilled', {
      status: 'success',
      observation: { complete: true, truncated: false },
    });
    assert.equal(settlement.state, 'error');
    assert.equal(settlement.complete, false);
    assert.equal(settlement.truncated, false);
  });
});
