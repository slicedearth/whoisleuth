import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as baseline from '../frontend/src/lib/analysis/page-baseline.ts';
import * as comparison from '../frontend/src/lib/analysis/page-similarity.ts';
import { requiredValue } from './value-assertions.mts';
import { extractHtmlSignals } from '../lib/html-signals.mts';

const ISO = '2026-07-13T04:05:06.000Z';
const LATER = '2026-07-13T05:06:07.000Z';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);

function stored(overrides = {}) {
  return {
    baselineVersion: 1,
    domain: 'official.example',
    lookupDomain: 'official.example',
    observedAt: ISO,
    pageIdentityVersion: 3,
    fingerprintVersion: 1,
    pageTitle: 'Account centre',
    canonicalHost: 'www.official.example',
    faviconHash: null,
    faviconPHash: null,
    normalizedHtml: { algorithm: 'sha256', value: SHA_A, tokenCount: 20, truncated: false },
    visibleText: { algorithm: 'simhash64-v1', value: '0000000000000000', tokenCount: 12, featureCount: 10, truncated: false },
    domStructure: { algorithm: 'sha256', value: SHA_B, nodeCount: 15, parser: 'static-tag-sequence-v1', truncated: false },
    formStructure: { algorithm: 'sha256', value: SHA_C, formCount: 1, controlCount: 2, truncated: false },
    resourceHosts: { algorithm: 'set-sha256', value: SHA_B, values: ['cdn.example', 'images.example'], truncated: false },
    trackingIdentifiers: { algorithm: 'set-sha256', value: SHA_C, values: [{ type: 'analytics-property', value: 'G-ABC123' }], truncated: false },
    complete: true,
    truncated: false,
    ...overrides,
  };
}

type PageComparison = NonNullable<ReturnType<typeof comparison.comparePageBaselines>>;
type PageComparisonComponent = PageComparison['components'][number];

function item(result: PageComparison, id: string): PageComparisonComponent {
  const entry = result.components.find((component) => component.id === id);
  assert.ok(entry);
  return entry;
}

describe('explainable page-baseline comparison', () => {
  test('a shared stylesheet host does not make different observed pages a strong match', async () => {
    const stylesheet = '<link rel="stylesheet" href="https://assets.shared.example/theme.css">';
    const reading = stylesheet + '<article><h1>Public library opening hours</h1><p>Print collections and reading room allocations.</p><figure><figcaption>Archives and maps</figcaption></figure></article>';
    const garden = stylesheet + '<main><nav><ul><li>Spring vegetable harvest</li><li>Water storage maintenance</li></ul></nav><aside><h2>Riverside field notes</h2><dl><dt>Seed</dt><dd>Broad beans</dd></dl></aside></main>';
    async function observed(html: string, domain: string) {
      const origin = `https://${domain}`;
      const signals = await extractHtmlSignals(html, domain, { baseUrl: origin, documentOrigin: origin, observedAt: ISO, includePageIdentity: true });
      return requiredValue(baseline.createPageBaseline(domain, { ...signals, domain }));
    }
    const reference = await observed(reading, 'reading-room.example');
    const unrelated = requiredValue(comparison.comparePageBaselines(reference, await observed(garden, 'growing.example')));
    assert.equal(item(unrelated, 'resource_hosts').status, 'same');
    assert.equal(item(unrelated, 'visible_text').status, 'different');
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(unrelated), false);
    const repeated = requiredValue(comparison.comparePageBaselines(reference, await observed(reading, 'reading-copy.example')));
    assert.equal(item(repeated, 'normalized_html').status, 'same');
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(repeated), true);
  });
  test('preserves public baselines without comparing different parser algorithms', () => {
    const old = stored({ faviconHash: SHA_D });
    const current = stored({
      fingerprintVersion: 2,
      domStructure: { ...old.domStructure, parser: 'html-tree-v2' },
      faviconHash: SHA_D,
    });
    assert.equal(baseline.normalizePageBaseline(old)?.fingerprintVersion, 1);
    assert.equal(baseline.normalizePageBaseline(current)?.fingerprintVersion, 2);
    assert.equal(baseline.normalizePageBaseline({ ...current, domStructure: old.domStructure }), null);
    const result = requiredValue(comparison.comparePageBaselines(old, current));
    assert.equal(result.partial, true);
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(result), false);
    assert.equal(item(result, 'favicon').status, 'same');
    assert.equal(result.components.filter((component) => component.id !== 'favicon').every((component) => component.status === 'unavailable'), true);
    assert.equal(result.components.some((component) => component.status === 'different'), false);
  });

  test('reports independent identical components without an aggregate score', () => {
    const result = requiredValue(comparison.comparePageBaselines(stored(), stored({ domain: 'observed.example', lookupDomain: 'observed.example', observedAt: LATER })));
    assert.equal(result.comparisonVersion, 3);
    assert.deepEqual(result.counts, { same: 6, overlap: 0, different: 0, notObserved: 1, unavailable: 0 });
    assert.equal(result.partial, false);
    assert.equal('score' in result, false);
    assert.equal('similarity' in result, false);
    assert.equal(item(result, 'visible_text').agreementPercent, 100);
    assert.equal(item(result, 'visible_text').hammingDistance, 0);
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(result), true);
  });

  test('keeps exact component differences separate', () => {
    const result = requiredValue(comparison.comparePageBaselines(stored(), stored({
      normalizedHtml: { algorithm: 'sha256', value: SHA_D, tokenCount: 20, truncated: false },
      domStructure: { algorithm: 'sha256', value: SHA_D, nodeCount: 15, parser: 'static-tag-sequence-v1', truncated: false },
    })));
    assert.equal(item(result, 'normalized_html').status, 'different');
    assert.equal(item(result, 'dom_structure').status, 'different');
    assert.equal(item(result, 'form_structure').status, 'same');
  });

  test('reports close parse-token structure fingerprints as an explainable overlap', () => {
    const result = requiredValue(comparison.comparePageBaselines(stored({
      domStructure: {
        algorithm: 'sha256', value: SHA_B, nodeCount: 15, parser: 'static-tag-sequence-v1', truncated: false,
        similarity: { algorithm: 'simhash64-v1', value: '0000000000000000', tokenCount: 15, featureCount: 13, truncated: false },
      },
    }), stored({
      domStructure: {
        algorithm: 'sha256', value: SHA_D, nodeCount: 16, parser: 'static-tag-sequence-v1', truncated: false,
        similarity: { algorithm: 'simhash64-v1', value: '000000000000000f', tokenCount: 16, featureCount: 14, truncated: false },
      },
    })));
    const structure = item(result, 'dom_structure');
    assert.equal(structure.status, 'overlap');
    assert.equal(structure.hammingDistance, 4);
    assert.equal(structure.agreementPercent, 94);
    assert.match(structure.detail, /does not establish copying/u);
  });

  test('reports visible-text bit agreement without calling it copied-text percentage', () => {
    const result = requiredValue(comparison.comparePageBaselines(stored(), stored({
      visibleText: { algorithm: 'simhash64-v1', value: 'f000000000000000', tokenCount: 12, featureCount: 10, truncated: false },
    })));
    const visible = item(result, 'visible_text');
    assert.equal(visible.hammingDistance, 4);
    assert.equal(visible.agreementPercent, 94);
    assert.match(visible.detail, /not a percentage of copied text/i);
  });

  test('does not treat absent optional fingerprints as a positive match', () => {
    const neither = requiredValue(comparison.comparePageBaselines(stored({ visibleText: null, formStructure: null }), stored({ visibleText: null, formStructure: null })));
    assert.equal(item(neither, 'visible_text').status, 'not_observed');
    assert.equal(item(neither, 'form_structure').status, 'not_observed');
    assert.equal(neither.counts.same, 4);
    assert.equal(item(neither, 'favicon').status, 'not_observed');

    const one = requiredValue(comparison.comparePageBaselines(stored({ visibleText: null, formStructure: null }), stored()));
    assert.equal(item(one, 'visible_text').status, 'unavailable');
    assert.equal(item(one, 'form_structure').status, 'unavailable');
  });

  test('compares favicons exactly before using bounded perceptual distance', () => {
    const exact = requiredValue(comparison.comparePageBaselines(
      stored({ faviconHash: SHA_A, faviconPHash: '0f0f0f0f0f0f0f0f' }),
      stored({ faviconHash: SHA_A, faviconPHash: 'f0f0f0f0f0f0f0f0' }),
    ));
    assert.equal(item(exact, 'favicon').status, 'same');

    const near = requiredValue(comparison.comparePageBaselines(
      stored({ faviconHash: SHA_A, faviconPHash: '0f0f0f0f0f0f0f0f' }),
      stored({ faviconHash: SHA_D, faviconPHash: '0f0f0f0f0f0f0f07' }),
    ));
    assert.equal(item(near, 'favicon').status, 'overlap');
    assert.equal(item(near, 'favicon').hammingDistance, 1);
  });

  test('reports bounded set equality, overlap, and disjoint sets independently', () => {
    const result = requiredValue(comparison.comparePageBaselines(stored(), stored({
      resourceHosts: { algorithm: 'set-sha256', value: SHA_D, values: ['cdn.example', 'other.example'], truncated: false },
      trackingIdentifiers: { algorithm: 'set-sha256', value: SHA_D, values: [{ type: 'tag-container', value: 'GTM-OTHER' }], truncated: false },
    })));
    const hosts = item(result, 'resource_hosts');
    assert.equal(hosts.status, 'overlap');
    assert.deepEqual(hosts.sharedValues, ['cdn.example']);
    assert.deepEqual([hosts.referenceCount, hosts.observedCount, hosts.sharedCount], [2, 2, 1]);
    assert.equal(item(result, 'tracking_identifiers').status, 'different');
  });

  test('does not treat two empty sets as a positive match', () => {
    const empty = { algorithm: 'set-sha256', value: null, values: [], truncated: false };
    const result = requiredValue(comparison.comparePageBaselines(stored({ resourceHosts: empty, trackingIdentifiers: empty }), stored({ resourceHosts: empty, trackingIdentifiers: empty })));
    assert.equal(item(result, 'resource_hosts').status, 'not_observed');
    assert.equal(item(result, 'tracking_identifiers').status, 'not_observed');
    assert.equal(item(result, 'resource_hosts').sharedCount, 0);
  });

  test('marks capped evidence partial while preserving component observations', () => {
    const result = requiredValue(comparison.comparePageBaselines(stored({
      normalizedHtml: { algorithm: 'sha256', value: SHA_A, tokenCount: 20, truncated: true },
      resourceHosts: { algorithm: 'set-sha256', value: SHA_B, values: ['cdn.example'], truncated: true },
      complete: false,
      truncated: true,
    }), stored()));
    assert.equal(result.partial, true);
    assert.equal(item(result, 'normalized_html').status, 'same');
    assert.equal(item(result, 'normalized_html').partial, true);
    assert.equal(item(result, 'resource_hosts').partial, true);
    assert.match(item(result, 'resource_hosts').outcome, /partial evidence/i);
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(result), false);
  });

  test('keeps incomplete non-truncated baselines partial and out of strong matches', () => {
    const incompleteReference = requiredValue(comparison.comparePageBaselines(
      stored({ complete: false, truncated: false }),
      stored(),
    ));
    const incompleteObserved = requiredValue(comparison.comparePageBaselines(
      stored(),
      stored({ complete: false, truncated: false }),
    ));

    for (const result of [incompleteReference, incompleteObserved]) {
      assert.equal(result.partial, true);
      assert.equal(result.counts.same, 6);
      assert.equal(comparison.hasStrongPageIdentityReviewMatch(result), false);
    }
  });

  test('requires two complete strong components for the shared review marker', () => {
    const weak = requiredValue(comparison.comparePageBaselines(stored(), stored({
      normalizedHtml: { algorithm: 'sha256', value: SHA_D, tokenCount: 20, truncated: false },
      visibleText: { algorithm: 'simhash64-v1', value: 'ffffffffffffffff', tokenCount: 12, featureCount: 10, truncated: false },
      domStructure: { algorithm: 'sha256', value: SHA_D, nodeCount: 15, parser: 'static-tag-sequence-v1', truncated: false },
      formStructure: null,
    })));
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(weak), false);
    assert.equal(comparison.hasStrongPageIdentityReviewMatch(null), false);
  });

  test('fails closed for unsupported or malformed baseline contracts', () => {
    assert.equal(comparison.comparePageBaselines(null, stored()), null);
    assert.equal(comparison.comparePageBaselines(stored({ baselineVersion: 2 }), stored()), null);
    assert.equal(comparison.comparePageBaselines(stored(), stored({ normalizedHtml: null })), null);
  });

  test('strict normalization drops unknown and hostile fields from the result', () => {
    const result = requiredValue(comparison.comparePageBaselines(
      { ...stored(), rawHtml: '<secret>', injected: 'private' },
      { ...stored(), rawResponse: 'private response' },
    ));
    assert.doesNotMatch(JSON.stringify(result), /secret|private|rawHtml|rawResponse|injected/);
  });

  test('is deterministic and does not mutate either input', () => {
    const reference = stored();
    const observed = stored({ observedAt: LATER });
    const beforeReference = structuredClone(reference);
    const beforeObserved = structuredClone(observed);
    const first = comparison.comparePageBaselines(reference, observed);
    const second = comparison.comparePageBaselines(reference, observed);
    assert.deepEqual(first, second);
    assert.deepEqual(reference, beforeReference);
    assert.deepEqual(observed, beforeObserved);
  });

  test('uses the same strict current schema as saved Brand Profile baselines', () => {
    assert.deepEqual(baseline.normalizePageBaseline(stored()), stored());
    assert.ok(comparison.comparePageBaselines(stored(), stored()));
  });
});
