import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  canonicalBulkTargets,
  failedBulkScanResult,
  normalizeBulkScanResult,
} from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { fromBulkSessionResult, toBulkSessionResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { buildBulkDomainComparison } from '../frontend/src/lib/analysis/bulk-domain-comparison.ts';
import { normalizeBulkSessionResult } from '../frontend/src/lib/analysis/bulk-session-model.ts';
import { buildBulkResultDisplayRows } from '../frontend/src/lib/analysis/bulk-route-model.ts';
import { eligibleLookupDate } from '../lib/lookup-key-facts.mts';
import type { CompactLookupHttpResponse } from '../frontend/src/lib/analysis/lookup-response.ts';

test('DNS comparison uses qualified live queries without upgrading lost or contradictory evidence after compaction', () => {
  const observedAt = '2026-07-20T00:00:00.000Z';
  const row = (domain: string, hasMx: boolean, mxPresent: boolean, contradictory = false) => {
    const body = {
      observedAt,
      availability: {
        applicable: true, domain, state: 'registered', confidence: 'high', hasMx, hasNullMx: false,
        dns: {
          status: contradictory ? 'success' : 'partial', source: 'dns', observedAt, complete: contradictory,
          records: {
            a: ['192.0.2.1'], aaaa: [], cname: [], caa: [],
            mx: mxPresent ? [{ priority: 10, exchange: 'mail.example' }] : [],
          },
          diagnostics: {
            a: { status: 'success', detail: 'records', ...(contradictory ? { error: 'SERVFAIL' } : {}) },
            mx: mxPresent ? { status: 'success', detail: 'records', ...(contradictory ? { error: 'SERVFAIL' } : {}) } : { status: 'not_found', detail: 'no_data' },
            dmarc: contradictory ? { status: 'not_found', detail: 'no_data' } : { status: 'error', detail: 'server_failure' },
          },
        },
      },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } as const satisfies CompactLookupHttpResponse;
    return normalizeBulkScanResult(body, { targetDomain: domain, mode: 'deep', profile: null, candidate: null });
  };
  const left = row('left.example', false, false), right = row('right.example', true, true);
  const compare = (leftRow: typeof left, rightRow: typeof right) => buildBulkDomainComparison(
    toBulkSessionResult(leftRow), toBulkSessionResult(rightRow), observedAt,
    { now: Date.parse(observedAt), leftDnsQueryStates: leftRow.dnsQueryStates, rightDnsQueryStates: rightRow.dnsQueryStates },
  )!;
  const live = compare(left, right);
  assert.equal(live.rows.find(field => field.id === 'dns-a')?.state, 'equal');
  assert.equal(live.rows.find(field => field.id === 'dns-aaaa')?.state, 'unavailable');
  assert.equal(live.rows.find(field => field.id === 'mail')?.state, 'different');
  const contradictory = compare(row('left.example', false, true), right);
  assert.equal(contradictory.rows.find(field => field.id === 'mail')?.state, 'unavailable');

  const failed = row('left.example', true, true, true);
  const reopened = fromBulkSessionResult(normalizeBulkSessionResult(toBulkSessionResult(failed))!);
  for (const candidate of [failed, reopened]) {
    const comparison = compare(candidate, right);
    for (const id of ['dns-a', 'mail']) assert.equal(comparison.rows.find(item => item.id === id)?.state, 'unavailable', id);
  }

  const saved = toBulkSessionResult(left);
  assert.equal(Object.hasOwn(saved, 'dnsQueryStates'), false);
  const restored = fromBulkSessionResult(normalizeBulkSessionResult(JSON.parse(JSON.stringify(saved)))!);
  assert.equal(compare(restored, right).rows.find(field => field.id === 'mail')?.state, 'unavailable');
});

describe('Bulk scan normalizer', () => {
  test('failed rows retain error provenance and unknown profile conclusions through the same projection owner', () => {
    for (const state of ['ready', 'unavailable'] as const) {
      const result = failedBulkScanResult('Collection unavailable.', {
        targetDomain: 'BÜCHER.example', mode: 'deep', profile: null, profileSourceState: state,
        candidate: { domain: 'xn--bcher-kva.example', source: 'manual', mutationTypes: ['dictionary'], certificateTransparency: null },
      });
      assert.equal(result.domain, 'xn--bcher-kva.example');
      assert.equal(result.risk, null);
      assert.equal(result.opportunity, null);
      assert.equal(result.saved.scanDepth, 'deep');
      assert.equal(result.saved.profileContext.sourceState, state);
      assert.equal(result.saved.faviconMatch, null);
      assert.deepEqual(result.sourceCoverage, [{ source: 'lookup', state: 'error' }]);
      assert.deepEqual(result.mutationTypes, ['dictionary']);
      assert.equal(result.registrant, null);
      assert.equal(result.abuseEvidence, null);
      const saved = toBulkSessionResult(result);
      assert.equal(saved.status, 'error');
      assert.equal(saved.error, 'Collection unavailable.');
      assert.equal(saved.risk, null);
    }
  });
  test('carries the source observation time into live export provenance without substituting a local clock', () => {
    const context = { targetDomain: 'candidate.example', mode: 'deep', profile: null, candidate: null } as const;
    for (const observedAt of ['2026-08-01T01:00:00+01:00', undefined, null, 'invalid', '2026-08-01T01:00:00']) {
      const body = {
        ...(observedAt === undefined ? {} : { observedAt }),
        availability: { applicable: true, domain: 'candidate.example', state: 'registered', confidence: 'high' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      } as const satisfies CompactLookupHttpResponse;
      const row = normalizeBulkScanResult(body, context);
      assert.equal(row.saved.observedAt, observedAt === '2026-08-01T01:00:00+01:00' ? '2026-08-01T00:00:00.000Z' : null);
    }
  });

  test('unknown and observed password flags survive display, save and reopen', () => {
    const targetDomain = 'candidate.example';
    for (const flag of [true, false, null, undefined]) {
      const row = normalizeBulkScanResult({
        availability: { applicable: true, domain: targetDomain, state: 'registered', confidence: 'high',
          ...(flag !== undefined ? { hasPasswordField: flag } : {}) },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }, { targetDomain, mode: 'deep', profile: null, candidate: null });
      const stored = normalizeBulkSessionResult(JSON.parse(JSON.stringify(toBulkSessionResult(row))));
      assert.ok(stored);
      for (const value of [row, row.saved, stored, fromBulkSessionResult(stored)]) {
        assert.equal(value.hasPasswordField, flag ?? null);
      }
    }
  });

  test('retains only bounded derived evidence with separate source states', () => {
    const body = {
      availability: {
        applicable: true,
        domain: 'candidate.example',
        state: 'registered',
        confidence: 'high',
        registrar: { name: 'Example Registrar' },
        nameservers: ['ns1.candidate.example'],
        registrant: {
          name: 'Example Registrant',
          email: 'review@example.test',
          raw: 'must not persist',
        },
        abuse: { email: 'abuse@example.test', raw: 'must not persist' },
        hasMx: true,
        hasSpf: false,
        hasDmarc: null,
        dns: {
          status: 'success',
          records: { a: ['192.0.2.10'], aaaa: [], cname: [], caa: [] },
        },
        pageIdentity: { publicationMetadata: { version: 1, marker: 'publication metadata must not persist' } },
        http: { response: { deliveryMetadata: { version: 1, marker: 'delivery metadata must not persist' } } },
      },
      diagnostics: {
        version: 7,
        rdap: { status: 'complete' },
        whois: { status: 'skipped' },
        availability: { status: 'complete' },
      },
    } as unknown as CompactLookupHttpResponse;

    const result = normalizeBulkScanResult(body, {
      targetDomain: 'candidate.example',
      mode: 'deep',
      profile: null,
      candidate: {
        domain: 'candidate.example',
        source: 'manual',
        mutationTypes: ['dictionary'],
        certificateTransparency: null,
      },
    });

    assert.equal(result.domain, 'candidate.example');
    assert.equal(result.saved.scanDepth, 'deep');
    assert.equal(result.registrar, 'Example Registrar');
    assert.deepEqual(result.mutationTypes, ['dictionary']);
    assert.deepEqual(result.registrant, {
      name: 'Example Registrant',
      org: null,
      email: 'review@example.test',
    });
    assert.deepEqual(result.abuseEvidence, { abuseEmail: 'abuse@example.test' });
    assert.deepEqual(result.sourceCoverage, [
      { source: 'rdap', state: 'complete', observedAt: null },
      { source: 'whois', state: 'skipped', observedAt: null },
      { source: 'availability', state: 'complete', observedAt: null },
      { source: 'dns', state: 'complete', observedAt: null },
    ]);
    assert.doesNotMatch(JSON.stringify(result), /must not persist|publication metadata|delivery metadata/u);

    assert.equal(result.saved.profileContext.sourceState, 'ready');
    assert.equal(result.saved.profileContext.activeProfileId, null);
    assert.equal(result.saved.hasActiveBrandProfile, false);
    assert.equal(result.faviconMatch, null);
    assert.equal(result.reusesOfficialAssets, null);
    assert.ok(result.risk !== null && result.risk > 0);
    assert.ok(result.saved.riskModelVersion !== null);
    assert.ok(result.saved.riskFactors.length > 0);

    const portableRow = toBulkSessionResult(result);
    const persisted = normalizeBulkSessionResult(portableRow);
    assert.ok(persisted);
    assert.equal(persisted.risk, result.risk);
    assert.equal(persisted.riskModelVersion, result.saved.riskModelVersion);
    assert.deepEqual(persisted.riskFactors, result.saved.riskFactors);
    assert.equal(persisted.trusted, null);
    assert.equal(persisted.faviconMatch, null);
    assert.deepEqual(persisted.relationship.officialAssetHosts, []);
  });

  test('a DNS collection without a usable time reaches no mail flag, score or explanation, beside other evidence', () => {
    const query = { status: 'success', detail: 'records' };
    const read = (clock: Readonly<Record<string, unknown>>) => normalizeBulkScanResult({
      availability: {
        applicable: true, domain: 'candidate.example', state: 'registered', confidence: 'high', activityStatus: 'active',
        hasPasswordField: true, phishingLanguageMatch: true, hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: false,
        dns: { source: 'dns', truncated: false, diagnostics: { mx: query, spf: query, dmarc: { status: 'not_found', detail: 'no_data' } },
          records: { mx: [{ priority: 10, exchange: 'mx.candidate.example' }], spf: ['v=spf1 -all'], dmarc: [] }, ...clock },
      },
      diagnostics: { rdap: { status: 'complete' }, availability: { status: 'complete' } },
    } as unknown as CompactLookupHttpResponse, { targetDomain: 'candidate.example', mode: 'deep', profile: null, candidate: null });
    const flags = ({ saved: { hasMx, hasSpf, hasDmarc } }: ReturnType<typeof read>) => [hasMx, hasSpf, hasDmarc];
    const dated = read({ status: 'success', complete: true, observedAt: '2026-10-01T00:00:00.000Z' });
    assert.deepEqual(flags(dated), [true, true, false]);
    assert.ok(dated.risk);
    const refused = read({ status: 'partial', complete: false, observedAt: null });
    assert.deepEqual(flags(refused), [null, null, null]);
    assert.deepEqual([refused.risk, refused.saved.riskScore, refused.saved.riskModelVersion, refused.saved.riskFactors], [null, null, null, []]);
    assert.equal(refused.hasPasswordField, true, 'the page evidence stays');
    assert.equal(normalizeBulkSessionResult(toBulkSessionResult(refused))?.risk, null);
    // An older partial answer that never recorded a time keeps the score that it always had.
    const older = read({ status: 'partial', complete: false });
    assert.deepEqual([flags(older), older.risk], [flags(dated), dated.risk]);
  });

  test('persists null rather than negative profile conclusions when profile context is unavailable', () => {
    const body = {
      availability: {
        applicable: true,
        domain: 'candidate.invalid',
        state: 'registered',
        confidence: 'high',
        faviconHash: 'a'.repeat(64),
      },
      diagnostics: {
        version: 7,
        rdap: { status: 'complete' },
        whois: { status: 'skipped' },
        availability: { status: 'complete' },
      },
    } as const satisfies CompactLookupHttpResponse;
    const result = normalizeBulkScanResult(body, {
      targetDomain: 'candidate.invalid',
      mode: 'deep',
      profile: null,
      profileSourceState: 'unavailable',
      candidate: null,
    });

    assert.equal(result.trusted, null);
    assert.equal(result.faviconMatch, null);
    assert.equal(result.faviconNearMatch, null);
    assert.equal(result.reusesOfficialAssets, null);
    assert.equal(result.risk, null);
    assert.equal(result.saved.hasActiveBrandProfile, null);
    assert.equal(result.saved.faviconMatch, null);
    assert.equal(result.saved.faviconNearMatch, null);
    assert.equal(result.saved.reusesOfficialAssets, null);
    assert.equal(result.saved.idnReferenceMatch, null);
    assert.equal(result.saved.pageBaselineMatch, null);
    assert.equal(result.saved.riskModelVersion, null);
    assert.equal(result.saved.riskScore, null);
    assert.deepEqual(result.saved.riskFactors, []);
    assert.equal(result.saved.profileContext.sourceState, 'unavailable');
    assert.match(result.saved.profileContext.limitation, /remain inconclusive/u);

    const persisted = normalizeBulkSessionResult(toBulkSessionResult(result));
    assert.ok(persisted);
    assert.equal(persisted.risk, null);
    assert.equal(persisted.riskModelVersion, null);
    assert.deepEqual(persisted.riskFactors, []);
    assert.equal(persisted.idnReferenceMatch, null);
    assert.equal(persisted.pageBaselineMatch, null);
    assert.equal(persisted.profileContext.sourceState, 'unavailable');
    assert.match(persisted.profileContext.limitation, /remain inconclusive/u);
  });

  test('canonicalises and de-duplicates registrable collection targets before requests', () => {
    assert.deepEqual(canonicalBulkTargets([
      'BÜCHER.example.',
      'xn--bcher-kva.example',
      'portal.example.test',
      'example.test',
      'BAD_VALUE',
    ]), [
      'xn--bcher-kva.example',
      'example.test',
      'bad_value',
    ]);
  });

  test('no unsupported URL can fall back to a raw queue or failed-row identity', () => {
    const context = { mode: 'fast', profile: null, candidate: null } as const;
    const rejected = [
      'https://192.0.2.1/path?private=value#fragment', 'https://[2001:db8::1]/path',
      'https://intranet/path', '192.0.2.1:80/path', 'intranet?private=value',
      '[2001:db8::1]/path', '[2001:db8::1]:443', 'https://[2001:db8::1]:8443/path',
      'https://synthetic@alpha.example/path', 'ftp://alpha.example/path',
      'https:///alpha.example', 'mailto:one@alpha.example', 'not a target', '',
    ];
    assert.deepEqual(canonicalBulkTargets(rejected), []);
    for (const targetDomain of rejected) {
      assert.throws(() => failedBulkScanResult('Failed', { ...context, targetDomain }), /no admitted target/u);
    }
    const plain = ['192.0.2.1', '2001:db8::1', 'as64496', '064496', 'bad-label'];
    assert.deepEqual(canonicalBulkTargets(plain), plain);
    assert.deepEqual(canonicalBulkTargets(['[2001:DB8::1]', '2001:db8::1']), ['2001:db8::1']);
    for (const targetDomain of plain) {
      assert.equal(failedBulkScanResult('Failed', { ...context, targetDomain }).domain, targetDomain);
    }
  });

  test('uses the validated registrable evidence target as every Bulk row identity', () => {
    const body = {
      availability: {
        applicable: true,
        domain: 'example.test',
        state: 'registered',
        confidence: 'high',
      },
      diagnostics: {
        version: 7,
        rdap: { status: 'complete' },
        whois: { status: 'skipped' },
        availability: { status: 'complete' },
      },
    } as const satisfies CompactLookupHttpResponse;

    const result = normalizeBulkScanResult(body, {
      targetDomain: 'example.test',
      mode: 'fast',
      profile: null,
      candidate: null,
    });

    assert.equal(body.availability.domain, 'example.test');
    assert.equal(result.domain, 'example.test');
    assert.equal(result.saved.domain, 'example.test');
    assert.equal(toBulkSessionResult(result).domain, 'example.test');
  });

  test('rejects a result whose registrable evidence target differs from the queued target', () => {
    const body = {
      availability: {
        applicable: true,
        domain: 'example.test',
        state: 'registered',
        confidence: 'high',
      },
      diagnostics: {
        version: 7,
        rdap: { status: 'complete' },
        whois: { status: 'skipped' },
        availability: { status: 'complete' },
      },
    } as const satisfies CompactLookupHttpResponse;

    assert.throws(() => normalizeBulkScanResult(body, {
      targetDomain: 'other.test',
      mode: 'fast',
      profile: null,
      candidate: null,
    }), /does not match its registrable-domain evidence/u);
  });
});

test('Bulk qualifies the creation date by the registration source that supplied it, in page memory only', () => {
  const context = { targetDomain: 'candidate.example', mode: 'fast', profile: null, candidate: null } as const;
  const body = (rdap: Record<string, unknown>, source: string | undefined) => ({
    availability: { applicable: true, domain: 'candidate.example', state: 'registered', confidence: 'high',
      createdDateIso: '2024-03-01T00:00:00.000Z', ...(source ? { source } : {}) },
    diagnostics: { version: 7, rdap, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }) as unknown as CompactLookupHttpResponse;
  const qualified = normalizeBulkScanResult(body({ status: 'complete' }, 'rdap'), context);
  assert.deepEqual(qualified.registrationCreation, { createdAt: '2024-03-01T00:00:00.000Z', source: 'Registry RDAP' });
  assert.equal(normalizeBulkScanResult(body({ status: 'partial', complete: false }, 'rdap'), context).registrationCreation, null);
  assert.equal(normalizeBulkScanResult(body({ status: 'complete' }, undefined), context).registrationCreation, null, 'an unattributed date is not used');
  assert.equal(qualified.saved.createdDate, '2024-03-01T00:00:00.000Z', 'the displayed date is unchanged');
  for (const incomplete of [
    body({ status: 'success', fetchedAt: '2024-01-01T00:00:00Z' }, 'rdap'),
    body({ status: 'success', truncated: true }, 'rdap'),
    { ...body({ status: 'success' }, 'rdap'), observedAt: '2023-01-01T00:00:00Z' },
  ]) {
    const limited = normalizeBulkScanResult(incomplete, context);
    assert.equal(limited.saved.createdDate, null);
    assert.equal(limited.registrationCreation, null);
  }
  assert.equal(Object.hasOwn(toBulkSessionResult(qualified), 'registrationCreation'), false);
});

test('the creation date in the Bulk list is the date and source that Lookup supports, or a dash', () => {
  const observedAt = '2026-03-01T00:00:00.000Z', rdapDate = '2024-03-01T09:30:00.000Z', whoisDate = '2020-01-05T00:00:00.000Z';
  const domain = 'candidate.example';
  const complete = { status: 'complete' }, failed = { status: 'error' }, partial = { status: 'partial', complete: false };
  const read = (source: string | undefined, created: string, rdap: object, whois: object) => {
    const body = { observedAt,
      availability: { applicable: true, domain, state: 'registered', confidence: 'high', createdDateIso: created, ...(source ? { source } : {}) },
      diagnostics: { version: 7, rdap, whois, availability: { status: 'complete' } },
      whoisDates: { domainName: domain, createdDateIso: whoisDate, expiryDateIso: null },
    } as unknown as CompactLookupHttpResponse;
    const row = normalizeBulkScanResult(body, { targetDomain: domain, mode: 'deep', profile: null, candidate: null });
    const expected = eligibleLookupDate({ type: 'domain', registrableDomain: domain, observedAt, availability: body.availability,
      diagnostics: body.diagnostics, whois: { parsed: body.whoisDates } }, 'createdDate')?.value ?? null;
    assert.equal(row.saved.createdDate, expected && new Date(expected).toISOString());
    const reopened = fromBulkSessionResult(normalizeBulkSessionResult(toBulkSessionResult(row))!);
    const [shown, afterReload] = [row, reopened].map((visible) => buildBulkResultDisplayRows({ visibleResults: [visible], allResults: [visible],
      shortlistedDomains: new Set(), caseByDomain: new Map(), reviewStateByDomain: new Map(), mutationLabels: {} })[0]!.created);
    assert.deepEqual(afterReload, shown, 'a saved session keeps the date and its source');
    return shown && [shown.date, shown.source];
  };
  assert.deepEqual(read('rdap', rdapDate, complete, complete), ['2024-03-01', 'RDAP'], 'conflicting publications are not mixed');
  assert.deepEqual(read('whois', whoisDate, failed, complete), ['2020-01-05', 'WHOIS']);
  assert.equal(read('rdap', rdapDate, partial, failed), null, 'an incomplete source supports no date');
  assert.equal(read('rdap', '2026-04-01T00:00:00.000Z', complete, failed), null, 'a date after the check is not used');
  assert.equal(read('rdap', 'unknown', complete, failed), null);
});
