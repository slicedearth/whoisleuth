import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  INVALID_AVAILABILITY_CAPTURE_RESPONSE,
  INVALID_DOMAIN_POSTURE_RESPONSE,
  MAX_AVAILABILITY_KEYS,
  clientHttpErrorMessage,
  parseAvailabilityCaptureResponse,
  parseDomainPostureHttpResponse,
} from '../frontend/src/lib/analysis/client-response-contracts.ts';
import { pagePublicationMetadataFixture } from './homepage-metadata-fixtures.mts';
import { PAGE_FINGERPRINT_VERSION } from '../packages/contracts/workspace-portability.mts';

const CHECKED_AT = '2026-07-27T00:00:00.000Z';

function availability(overrides = {}) {
  return {
    applicable: true,
    domain: 'example.test',
    state: 'registered',
    confidence: 'high',
    pageIdentity: null,
    faviconHash: null,
    faviconPHash: null,
    ...overrides,
  };
}

function postureCheck(overrides = {}) {
  return {
    id: 'spf',
    label: 'SPF',
    status: 'pass',
    summary: 'Restrictive fail-all policy',
    detail: '',
    records: ['v=spf1 -all'],
    remediation: '',
    ...overrides,
  };
}

function posture(overrides = {}) {
  return {
    domain: 'example.test',
    checkedAt: CHECKED_AT,
    dkimSelectors: [],
    retiredDkimSelectors: [],
    mailProtectionProfile: 'standard',
    summary: { pass: 1, warning: 0, danger: 0, info: 0 },
    checks: [postureCheck()],
    spfExpansion: {
      version: 1,
      state: 'complete',
      lookupLimit: 10,
      lookupsUsed: 1,
      voidLookupLimit: 2,
      voidLookups: 0,
      maxDepth: 5,
      dnsLookupTerms: 0,
      branches: [{
        domain: 'example.test',
        parent: null,
        relation: 'root',
        depth: 0,
        state: 'success',
        terminalPolicy: 'fail',
        dnsLookupTerms: 0,
        issues: [],
      }],
      issues: [],
    },
    dmarcAuthorizations: [],
    externalDependencies: [],
    ...overrides,
  };
}

describe('official-site capture response contract', () => {
  test('accepts a current bounded result for the requested domain without copying it', () => {
    const raw = availability({
      faviconHash: 'a'.repeat(64),
      faviconPHash: '1234567890abcdef',
      pageIdentity: {
        identityVersion: 3,
        source: 'html',
        status: 'success',
        observedAt: CHECKED_AT,
        fingerprints: { fingerprintVersion: 1 },
        publicationMetadata: pagePublicationMetadataFixture(),
      },
    });
    const parsed = parseAvailabilityCaptureResponse(raw, 'example.test');
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value, raw);
  });

  test('accepts a registrable response when the requested official hostname is retained', () => {
    const parsed = parseAvailabilityCaptureResponse(availability({
      domain: 'example.test',
      inputHostname: 'portal.example.test',
      registrableDomain: 'example.test',
    }), 'portal.example.test');
    assert.equal(parsed.ok, true);
  });

  test('binds declared capture identities to the exact hostname and its registration parent', () => {
    const host = 'portal.example.test';
    for (const fields of [
      { domain: 'other.test' }, { registrableDomain: 'other.test' }, { observationHostname: 'example.test' },
      { inputHostname: 'sibling.example.test' }, { inputHostname: 'https://portal.example.test/' },
      { isSubdomain: false }, { webObservationMode: 'selected_url' },
      { dns: { delegation: { domain: 'other.test' } } },
    ]) {
      assert.equal(parseAvailabilityCaptureResponse(availability({ inputHostname: host, ...fields }), host).ok, false);
    }
    assert.equal(parseAvailabilityCaptureResponse(availability({ inputHostname: host }), 'example.test').ok, false);
    assert.equal(parseAvailabilityCaptureResponse(availability(), host).ok, false);
    assert.equal(parseAvailabilityCaptureResponse(availability({
      domain: 'xn--bcher-kva.test', inputHostname: 'xn--bcher-kva.test', isSubdomain: false,
    }), 'BÜCHER.test.').ok, true);
  });

  test('rejects malformed, unrelated, oversized, and future-shaped results', () => {
    const oversized: Record<string, unknown> = availability();
    for (let index = 0; Object.keys(oversized).length <= MAX_AVAILABILITY_KEYS; index += 1) {
      oversized[`extra${index}`] = index;
    }
    const invalid = [
      null,
      [],
      {},
      availability({ applicable: false }),
      availability({ domain: 'other.test' }),
      availability({ state: 'future_state' }),
      availability({ confidence: 'future_confidence' }),
      availability({ pageIdentity: [] }),
      availability({ pageIdentity: {} }),
      availability({
        pageIdentity: {
          identityVersion: 3,
          source: 'html',
          status: 'success',
          observedAt: CHECKED_AT,
          fingerprints: { fingerprintVersion: PAGE_FINGERPRINT_VERSION + 1 },
        },
      }),
      availability({
        pageIdentity: {
          identityVersion: 3,
          source: 'html',
          status: 'success',
          observedAt: CHECKED_AT,
          fingerprints: { fingerprintVersion: 1 },
          publicationMetadata: { ...pagePublicationMetadataFixture(), version: 2 },
        },
      }),
      availability({ faviconHash: 'not-a-hash' }),
      availability({ faviconPHash: 'not-a-phash' }),
      oversized,
    ];
    for (const value of invalid) {
      assert.deepEqual(parseAvailabilityCaptureResponse(value, 'example.test'), {
        ok: false,
        error: INVALID_AVAILABILITY_CAPTURE_RESPONSE,
      });
    }
  });
});

describe('official-domain posture response contract', () => {
  test('binds posture reports to both selector groups and the submitted mail protection profile', () => {
    const requested = { dkimSelectors: ['a', 'b'], retiredDkimSelectors: ['old'], mailProtectionProfile: 'standard' as const };
    const report = posture({
      ...requested, dkimSelectors: ['b', 'a'],
      checks: [postureCheck({ id: 'dkim' }), postureCheck({ id: 'dkim_retired' })],
      summary: { pass: 2, warning: 0, danger: 0, info: 0 },
    });
    assert.equal(parseDomainPostureHttpResponse(report, 'example.test', requested).ok, true);
    for (const fields of [
      { mailProtectionProfile: 'parked' }, { dkimSelectors: ['a', 'a'] }, { retiredDkimSelectors: [] },
      { dkimSelectors: ['a', 'old'], retiredDkimSelectors: ['b'] },
      { checks: [postureCheck({ id: 'dkim' }), postureCheck()] },
    ]) assert.equal(parseDomainPostureHttpResponse({ ...report, ...fields }, 'example.test', requested).ok, false);
  });

  test('accepts a complete report whose summary matches its bounded checks', () => {
    const raw = posture();
    const parsed = parseDomainPostureHttpResponse(raw, 'example.test');
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value, raw);
  });

  test('rejects malformed reports before they reach the posture renderer', () => {
    const invalid = [
      null,
      {},
      posture({ domain: 'other.test' }),
      posture({ checkedAt: 'not-a-time' }),
      posture({ dkimSelectors: 'default' }),
      posture({ summary: { pass: 0, warning: 0, danger: 0, info: 0 } }),
      posture({ summary: { pass: 1, warning: 0, danger: 0, info: 0, future: 0 } }),
      posture({ checks: [] }),
      posture({ checks: [postureCheck({ status: 'future_status' })] }),
      posture({ checks: [postureCheck({ records: 'v=spf1 -all' })] }),
      posture({ checks: [postureCheck(), postureCheck()] }),
    ];
    for (const value of invalid) {
      assert.deepEqual(parseDomainPostureHttpResponse(value, 'example.test'), {
        ok: false,
        error: INVALID_DOMAIN_POSTURE_RESPONSE,
      });
    }
  });

  test('typed current policy scope is bound to the queried owner and does not fill missing legacy context', () => {
    const context = { version: 1, source: 'recursive_dns_txt', relation: 'exact', complete: true,
      owner: 'example.test', observedAt: CHECKED_AT, policy: 'reject', subdomainPolicy: 'quarantine', nonexistentPolicy: 'none', psd: 'u', testMode: false,
      discovery: [{ owner: 'example.test', state: 'observed', observedAt: CHECKED_AT }] };
    const check = postureCheck({ id: 'dmarc_inheritance', dmarcPolicyContext: context });
    const raw = posture({ checks: [check] });
    assert.equal(parseDomainPostureHttpResponse(raw, 'example.test').ok, true);
    for (const invalid of [
      { ...check, id: 'spf' },
      { ...check, dmarcPolicyContext: { ...context, version: 2 } },
      { ...check, dmarcPolicyContext: { ...context, rua: 'private@example.test' } },
      { ...check, dmarcPolicyContext: { ...context, discovery: [{ ...context.discovery[0]!, owner: 'other.test' }] } },
    ]) assert.equal(parseDomainPostureHttpResponse(posture({ checks: [invalid] }), 'example.test').ok, false);
    const legacy = posture({ checks: [postureCheck({ id: 'dmarc_inheritance' })] });
    const parsed = parseDomainPostureHttpResponse(legacy, 'example.test');
    assert.equal(parsed.ok, true);
    assert.equal('dmarcPolicyContext' in legacy.checks[0]!, false);
  });
});

test('client HTTP errors are sanitized and bounded', () => {
  const message = clientHttpErrorMessage(
    { error: `Failure\n${'x'.repeat(400)}` },
    503,
    'Request failed',
  );
  assert.equal(message.includes('\n'), false);
  assert.equal(message.length, 240);
  assert.equal(clientHttpErrorMessage({}, 502, 'Request failed'), 'Request failed (502)');
});
