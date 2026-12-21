import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildLookupEvidenceReplayDiff } from '../frontend/src/lib/analysis/lookup-evidence-replay-diff.ts';
import { lookupEvidenceReplayDiffLabel } from '../lib/lookup-evidence-replay-diff.mts';
import { buildLookupAssetGraph } from '../packages/investigation/lookup-asset-graph.mts';
import type { LookupEvidenceReplay } from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import {
  deliveryMetadataDisplay,
  publicationMetadataDisplay,
} from '../frontend/src/lib/analysis/lookup-homepage-metadata-display.ts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';

const OBSERVED_AT = '2026-08-01T00:00:00.000Z';

function replay(overrides: Partial<LookupEvidenceReplay> = {}): LookupEvidenceReplay {
  return {
    version: 1, schemaVersion: 27, digestSha256: 'a'.repeat(64), digestVerified: false,
    exportedAt: '2026-08-01T00:00:00.000Z', generatorVersion: '1.40.0', target: 'example.test', caseDomain: 'example.test', targetType: 'domain',
    availability: 'registered', confidence: 'high',
    sources: [{ id: 'dns', label: 'DNS', state: 'success', complete: true, observedAt: '2026-08-01T00:00:00.000Z', limitations: [] }],
    facts: [{ id: 'registration.domain', label: 'Domain', value: 'ns1.example.test', sourceId: 'dns', source: 'DNS', sourceState: 'success', sourceComplete: true }],
    contradictions: [], unknowns: [], recommendedSteps: [],
    pagePublicationMetadata: null,
    httpDeliveryMetadata: null,
    graph: buildLookupAssetGraph({ target: 'example.test' }),
    limitations: [],
    ...overrides,
  };
}

describe('offline Lookup evidence replay diff', () => {
  test('a complete DNS address list is not a clipped scalar preview', () => {
    const addresses = Array.from({length:12}, (_, i) => `2001:0db8:abcd:abcd:abcd:abcd:abcd:${i}`).join(' · ');
    assert.ok(addresses.length > 300);
    const report = replay({facts:[{id:'dns.aaaa',label:'AAAA address result',value:addresses,sourceId:'dns',
      source:'DNS',sourceState:'success',sourceComplete:true}]});
    assert.equal(buildLookupEvidenceReplayDiff(report,report).rows.find(row => row.id === 'fact:dns.aaaa')?.kind,'unchanged');
  });
  test('same retained value with unknown qualification is not presented as a change', () => {
    const capture = replay({ facts: [{ id: 'dns.a', label: 'A address result', value: '192.0.2.1', sourceId: 'dns', source: 'DNS',
      sourceState: 'unknown', sourceComplete: false }] });
    const report = buildLookupEvidenceReplayDiff(capture, capture);
    const row = report.rows.find(item => item.id === 'fact:dns.a');
    assert.ok(row);
    assert.equal(lookupEvidenceReplayDiffLabel(row), 'not comparable');
    assert.equal(report.counts.observedChanges, 0);
  });

  test('DNS-family failures and historical unknowns remain collection differences even when both values are present', () => {
    const before = replay({ facts: [{ id: 'dns.a', label: 'A address result', value: '192.0.2.1', sourceId: 'dns', source: 'DNS', sourceState: 'success', sourceComplete: true }] });
    const missingFamily = replay({ facts: [] });
    for (const [left, right] of [[before, missingFamily], [missingFamily, before]] as const) {
      assert.equal(buildLookupEvidenceReplayDiff(left, right).rows.find(row => row.id === 'fact:dns.a')?.kind, 'collection_quality_difference');
    }
    for (const [value, sourceState, sourceComplete, kind] of [
      ['DNS query timed out', 'error', false, 'collection_quality_difference'],
      ['Negative DNS outcome not recorded', 'unknown', false, 'collection_quality_difference'],
      ['DNS answer incomplete', 'partial', false, 'collection_quality_difference'],
      ['Name not found by resolver', 'not_found', true, 'observed_change'],
      ['No data for this record type (NODATA)', 'not_found', true, 'observed_change'],
    ] as const) {
      const after = replay({ facts: [{ ...before.facts[0]!, value, sourceState, sourceComplete }] });
      const result = buildLookupEvidenceReplayDiff(before, after);
      assert.equal(result.rows.find(row => row.id === 'fact:dns.a')?.kind, kind);
      assert.ok(result.rows.every(row => !/takedown|mitigated/iu.test(row.explanation)));
    }
  });
  test('separates incomplete publications from interpretation differences even when a value is present', () => {
    const report = buildLookupEvidenceReplayDiff(replay(), replay({
      generatorVersion: '1.41.0',
      sources: [{ id: 'dns', label: 'DNS', state: 'partial', complete: false, observedAt: null, limitations: [] }],
      facts: [{ id: 'registration.domain', label: 'Domain', value: 'ns2.example.test', sourceId: 'dns', source: 'DNS', sourceState: 'partial', sourceComplete: false }],
    }));

    assert.equal(report.counts.observedChanges, 0);
    assert.equal(report.counts.collectionDifferences, 2);
    assert.equal(report.counts.interpretationDifferences, 1);
  });

  test('keeps one-sided facts inconclusive when collection is incomplete', () => {
    const report = buildLookupEvidenceReplayDiff(replay(), replay({
      sources: [{ id: 'dns', label: 'DNS', state: 'unavailable', complete: false, observedAt: null, limitations: [] }],
      facts: [],
    }));
    assert.equal(report.rows.find((item) => item.label === 'Domain')?.kind, 'collection_quality_difference');
  });

  test('recognises the displayed not-found source token as incomplete for a missing fact', () => {
    const report = buildLookupEvidenceReplayDiff(replay(), replay({
      sources: [{ id: 'dns', label: 'DNS', state: 'not found', complete: null, observedAt: null, limitations: [] }],
      facts: [],
    }));
    assert.equal(report.rows.find((item) => item.label === 'Domain')?.kind, 'collection_quality_difference');
  });

  const nonPositiveSourceStates = [
    ['skipped', 'skipped', null],
    ['disabled', 'disabled', null],
    ['rate-limited', 'rate-limited', null],
    ['inconclusive', 'inconclusive', null],
    ['blocked', 'blocked', null],
    ['not-reported', 'not-reported', null],
    ['stale', 'stale', null],
    ['error', 'error', false],
    ['partial', 'partial', false],
    ['unavailable', 'unavailable', false],
    ['unsupported', 'unsupported', null],
    ['not-found', 'not-found', null],
    ['success without explicit completeness', 'success', null],
    ['complete marked incomplete', 'complete', false],
  ] as const;
  for (const [label, state, complete] of nonPositiveSourceStates) {
    test(`fails closed for a one-sided fact when its source is ${label}`, () => {
      const report = buildLookupEvidenceReplayDiff(replay(), replay({
        sources: [{ id: 'dns', label: 'DNS', state, complete, observedAt: null, limitations: [] }],
        facts: [],
      }));
      assert.equal(report.rows.find((item) => item.id === 'fact:registration.domain')?.kind, 'collection_quality_difference');
      assert.equal(report.counts.observedChanges, 0);
    });
  }

  test('allows a one-sided fact only with explicitly complete positive source states', () => {
    for (const state of ['complete', 'success', 'provided']) {
      const report = buildLookupEvidenceReplayDiff(replay(), replay({
        sources: [{ id: 'dns', label: 'DNS', state, complete: true, observedAt: OBSERVED_AT, limitations: [] }],
        facts: [],
      }));
      assert.equal(report.rows.find((item) => item.id === 'fact:registration.domain')?.kind, 'observed_change');
    }
  });

  test('does not treat a completeness flag as a positive source outcome', () => {
    for (const state of ['skipped', 'disabled', 'rate-limited', 'inconclusive', 'blocked', 'not-reported', 'stale', 'error', 'partial', 'unavailable', 'unsupported', 'not-found', 'unknown']) {
      const report = buildLookupEvidenceReplayDiff(replay(), replay({
        sources: [{ id: 'dns', label: 'DNS', state, complete: true, observedAt: OBSERVED_AT, limitations: [] }],
        facts: [],
      }));
      assert.equal(report.rows.find((item) => item.id === 'fact:registration.domain')?.kind, 'collection_quality_difference', state);
      assert.equal(report.counts.observedChanges, 0, state);
    }
  });

  test('uses the fact source only instead of unrelated incomplete sources', () => {
    const report = buildLookupEvidenceReplayDiff(replay({
      sources: [
        { id: 'dns', label: 'DNS', state: 'success', complete: true, observedAt: '2026-08-01T00:00:00.000Z', limitations: [] },
        { id: 'http', label: 'HTTP', state: 'partial', complete: false, observedAt: null, limitations: [] },
      ],
    }), replay({
      sources: [
        { id: 'dns', label: 'DNS', state: 'success', complete: true, observedAt: '2026-08-02T00:00:00.000Z', limitations: [] },
        { id: 'http', label: 'HTTP', state: 'unavailable', complete: false, observedAt: null, limitations: [] },
      ],
      facts: [],
    }));
    assert.equal(report.rows.find((item) => item.id === 'fact:registration.domain')?.kind, 'observed_change');
  });

  test('treats a retained fact source switch as collection provenance rather than target change', () => {
    const registrarFact = {
      id: 'registration.domain',
      label: 'Domain',
      value: 'ns1.example.test',
      sourceId: 'registrar',
      source: 'Registrar publication',
      sourceState: 'success',
      sourceComplete: true,
    } as const;
    const sources = [
      { id: 'dns', label: 'DNS', state: 'success', complete: true, observedAt: OBSERVED_AT, limitations: [] },
      { id: 'registrar', label: 'Registrar publication', state: 'success', complete: true, observedAt: OBSERVED_AT, limitations: [] },
    ];
    const sameValue = buildLookupEvidenceReplayDiff(replay({ sources }), replay({ sources, facts: [registrarFact] }));
    assert.equal(sameValue.rows.find((item) => item.id === 'fact:registration.domain')?.kind, 'collection_quality_difference');

    const changedValue = buildLookupEvidenceReplayDiff(replay({ sources }), replay({
      sources,
      facts: [{ ...registrarFact, value: 'ns2.example.test' }],
    }));
    const fact = changedValue.rows.find((item) => item.id === 'fact:registration.domain');
    assert.equal(fact?.kind, 'collection_quality_difference');
    assert.match(fact?.explanation ?? '', /source attribution changed/iu);
    assert.equal(changedValue.counts.observedChanges, 0);
  });

  test('requires the same target', () => {
    assert.throws(() => buildLookupEvidenceReplayDiff(replay(), replay({ target: 'other.test' })), /same target/iu);
  });

  test('preserves case-sensitive URL paths while normalising only the authority', () => {
    const source = [{ id: 'http', label: 'HTTP', state: 'success', complete: true, observedAt: OBSERVED_AT, limitations: [] }];
    const fact = (value: string) => [{
      id: 'website.final-url',
      label: 'Final website URL',
      value,
      sourceId: 'http',
      source: 'HTTP',
      sourceState: 'success',
      sourceComplete: true,
    }];
    const changedPath = buildLookupEvidenceReplayDiff(
      replay({ sources: source, facts: fact('https://EXAMPLE.test/Account') }),
      replay({ sources: source, facts: fact('https://example.test/account') }),
    );
    assert.equal(changedPath.rows.find((item) => item.id === 'fact:website.final-url')?.kind, 'observed_change');

    const sameAuthority = buildLookupEvidenceReplayDiff(
      replay({ sources: source, facts: fact('HTTPS://EXAMPLE.test/Account') }),
      replay({ sources: source, facts: fact('https://example.test/Account') }),
    );
    assert.equal(sameAuthority.rows.find((item) => item.id === 'fact:website.final-url')?.kind, 'unchanged');
  });

  test('separates complete metadata changes from partial and legacy representation differences', () => {
    const publication = publicationMetadataDisplay(pagePublicationMetadataFixture());
    const delivery = deliveryMetadataDisplay(httpDeliveryMetadataFixture());
    assert.ok(publication);
    assert.ok(delivery);

    const changedPublication = structuredClone(publication);
    const heading = changedPublication.rows.find((item) => item.id === 'publication.headings');
    assert.ok(heading);
    heading.value = heading.value.replace('H1 1', 'H1 2');
    const complete = buildLookupEvidenceReplayDiff(
      replay({ pagePublicationMetadata: publication, httpDeliveryMetadata: delivery }),
      replay({ pagePublicationMetadata: changedPublication, httpDeliveryMetadata: delivery }),
    );
    assert.equal(complete.rows.find((item) => item.id === 'metadata:publication.headings')?.kind, 'observed_change');

    changedPublication.complete = false;
    changedPublication.status = 'Partial';
    const partial = buildLookupEvidenceReplayDiff(
      replay({ pagePublicationMetadata: publication }),
      replay({ pagePublicationMetadata: changedPublication }),
    );
    assert.equal(partial.rows.find((item) => item.id === 'metadata:publication.headings')?.kind, 'collection_quality_difference');

    const legacy = buildLookupEvidenceReplayDiff(
      replay({ schemaVersion: 26, pagePublicationMetadata: null }),
      replay({ pagePublicationMetadata: publication }),
    );
    assert.equal(legacy.rows.find((item) => item.id === 'metadata:publication')?.kind, 'interpretation_difference');
  });
});
