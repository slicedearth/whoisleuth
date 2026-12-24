import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  applyCaseRelationshipClusterAdjustments,
  buildCaseRelationshipClusterExport,
  buildCaseRelationshipClusters,
  COMMON_INFRASTRUCTURE_CASE_THRESHOLD,
} from '../frontend/src/lib/analysis/case-relationship-clusters.ts';
import type {
  CaseRelationshipGroup,
  CaseRelationshipSummary,
} from '../frontend/src/lib/analysis/case-relationships.ts';

const NOW = '2026-07-29T00:00:00.000Z';

function relationship(
  type: string,
  value: string,
  cases: string[],
  overrides: Partial<CaseRelationshipGroup> = {},
): CaseRelationshipGroup {
  return {
    type,
    label: `Shared ${type}`,
    method: 'Exact retained fixture',
    value,
    cases: cases.map((domain) => ({ id: domain.replaceAll('.', '-'), domain })),
    description: 'Fixture relationship.',
    sources: ['fixture_source'],
    firstObservedAt: NOW,
    lastObservedAt: NOW,
    complete: true,
    truncated: false,
    limitations: [],
    ...overrides,
  };
}

function summary(groups: CaseRelationshipGroup[]): CaseRelationshipSummary {
  return {
    version: 1,
    groups,
    truncated: false,
    limitations: ['Fixture limitation.'],
  };
}

describe('case relationship clusters', () => {
  test('retains source-wide omissions through review and export without labelling retained components incomplete', () => {
    const groups = Array.from({ length: 51 }, (_, index) => relationship('certificate', `certificate-${index}`, [`a${index}.invalid`, `b${index}.invalid`]));
    const result = buildCaseRelationshipClusters(summary(groups));
    assert.equal(result.clusters.length, 50);
    assert.equal(result.truncated, true);
    const adjustments = { labels: {}, dismissed: [], merged: [], splitCases: {} };
    for (const output of [applyCaseRelationshipClusterAdjustments(result, adjustments), buildCaseRelationshipClusterExport(result, adjustments, NOW)]) {
      assert.ok(Array.isArray(output.limitations));
      assert.match(output.limitations.join(' '), /source relationship inventory is incomplete/u);
    }
    assert.ok(result.clusters.every(cluster => !cluster.truncated && cluster.complete));
    const complete = buildCaseRelationshipClusters(summary(groups.slice(0, 50)));
    assert.equal(complete.truncated, false);
    assert.doesNotMatch(applyCaseRelationshipClusterAdjustments(complete, adjustments).limitations.join(' '), /source relationship inventory is incomplete/u);
  });
  test('builds deterministic connected components while retaining source groups', () => {
    const source = summary([
      relationship('nameserver_set', 'ns.shared.invalid', ['one.invalid', 'two.invalid']),
      relationship('certificate', 'sha256:fixture', ['two.invalid', 'three.invalid']),
      relationship('tracking_identifier', 'tracker-fixture', ['separate.invalid', 'other.invalid']),
    ]);

    const first = buildCaseRelationshipClusters(source);
    const second = buildCaseRelationshipClusters({ ...source, groups: [...source.groups].reverse() });

    assert.equal(first.clusters.length, 2);
    assert.deepEqual(
      first.clusters.map((cluster) => cluster.cases.map((item) => item.domain)),
      [
        ['one.invalid', 'three.invalid', 'two.invalid'],
        ['other.invalid', 'separate.invalid'],
      ],
    );
    assert.deepEqual(
      first.clusters.map((cluster) => cluster.id).sort(),
      second.clusters.map((cluster) => cluster.id).sort(),
    );
    assert.equal(first.clusters[0]?.groups.length, 2);
    assert.deepEqual(first.clusters[0]?.sources, ['fixture_source']);
    assert.equal(first.clusters[0]?.complete, true);
  });

  test('qualifies high-degree common infrastructure without discarding it', () => {
    const cases = Array.from(
      { length: COMMON_INFRASTRUCTURE_CASE_THRESHOLD },
      (_, index) => `common-${index}.invalid`,
    );
    const result = buildCaseRelationshipClusters(summary([
      relationship('ip_address', '11.12.13.14', cases),
    ]));

    assert.equal(result.clusters[0]?.confidence, 'shared_infrastructure');
    assert.match(result.clusters[0]?.limitations[0] ?? '', /shared by many cases/iu);
  });

  test('qualifies an exact reviewed catalogue range without needing high local degree', async () => {
    const { COMMON_INFRASTRUCTURE_SNAPSHOT } = await import(
      '../frontend/src/lib/analysis/common-infrastructure.ts'
    );
    const source = COMMON_INFRASTRUCTURE_SNAPSHOT.sources.find((item) =>
      item.values.some((value) => /^\d/u.test(value)));
    assert.ok(source);
    const address = source.values.find((value) => /^\d/u.test(value))?.split('/')[0];
    assert.ok(address);
    const result = buildCaseRelationshipClusters(summary([
      relationship('ip_address', address, ['one.invalid', 'two.invalid']),
    ]));

    assert.equal(result.clusters[0]?.confidence, 'shared_infrastructure');
    assert.equal(result.clusters[0]?.infrastructureMatches[0]?.sourceId, source.id);
    assert.match(result.clusters[0]?.limitations[0] ?? '', /Exact catalogue match/iu);
  });

  test('splitting a bridge rebuilds only supported connected components, including their exported groups', () => {
    const edge = (left: string, right: string) => relationship('certificate', left + right, [left + '.invalid', right + '.invalid']);
    const chain = [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'e')];
    for (const groups of [chain.slice(0, 2), chain]) {
      const source = buildCaseRelationshipClusters(summary(groups));
      const before = structuredClone(source);
      const bridge = groups.length === 2 ? 'b-invalid' : 'c-invalid';
      const settings = { labels: {}, merged: [], dismissed: [], splitCases: { [source.clusters[0]!.id]: [bridge] } };
      const reviewed = applyCaseRelationshipClusterAdjustments(source, settings);
      assert.deepEqual(reviewed.clusters.map(item => item.groups.map(group => group.value)).sort(),
        groups.length === 2 ? [] : [['ab'], ['de']]);
      assert.equal(JSON.stringify(buildCaseRelationshipClusterExport(source, settings, NOW)).includes(bridge), false);
      assert.deepEqual(source, before);
    }
  });

  test('a partial group cannot attribute aggregate observations to its remaining members', () => {
    const source = buildCaseRelationshipClusters(summary([
      relationship('certificate', 'certificate-a', ['one.invalid', 'two.invalid', 'three.invalid']),
    ]));
    const reviewed = applyCaseRelationshipClusterAdjustments(source, {
      labels: {}, dismissed: [], merged: [], splitCases: { [source.clusters[0]!.id]: ['two-invalid'] },
    });
    const retained = reviewed.clusters[0]!;
    assert.equal(retained.cases.length, 2);
    assert.equal(retained.groups[0]?.cases.length, 2);
    assert.equal(retained.firstObservedAt, null);
    assert.deepEqual(retained.sources, []);
    assert.equal(retained.complete, false);
  });

  test('a second split keeps only the selected part in its labelled manual group and export', () => {
    const source = buildCaseRelationshipClusters(summary([
      relationship('certificate', 'a', ['one.invalid', 'two.invalid', 'three.invalid', 'four.invalid']),
      relationship('certificate', 'b', ['five.invalid', 'six.invalid']),
    ]));
    const original = source.clusters[0]!;
    const first = applyCaseRelationshipClusterAdjustments(source, {
      labels: {}, merged: [], dismissed: [], splitCases: { [original.id]: ['one-invalid'] },
    });
    const part = first.clusters[0]!;
    assert.equal(part.cases.length, 3);
    const settings = {
      labels: { [part.id]: 'Reviewed' }, dismissed: [],
      merged: [[part.id, first.clusters[1]!.id]],
      mergedParts: { [part.id]: { source: original.id, members: part.cases.map(item => item.id) } },
      splitCases: { [original.id]: ['one-invalid', 'two-invalid'] },
    };
    const reviewed = applyCaseRelationshipClusterAdjustments(source, settings);
    assert.equal(reviewed.clusters.length, 1);
    assert.equal(reviewed.clusters[0]?.label, 'Reviewed');
    assert.deepEqual(reviewed.clusters[0]?.cases.map(item => item.domain),
      ['five.invalid', 'four.invalid', 'six.invalid', 'three.invalid']);
    assert.deepEqual(buildCaseRelationshipClusterExport(source, settings, NOW).review, reviewed);
    const remaining = applyCaseRelationshipClusterAdjustments(source, {
      ...settings, splitCases: { [original.id]: [...settings.splitCases[original.id]!, 'three-invalid'] },
    });
    assert.equal(remaining.clusters[0]?.cases.length, 3);
    assert.deepEqual(remaining.clusters[0]?.groups.map(group => group.value), ['b']);
  });

  test('applies review-only labels, split, merge, and dismissal controls', () => {
    const source = buildCaseRelationshipClusters(summary([
      relationship('certificate', 'certificate-a', ['one.invalid', 'two.invalid']),
      relationship('tracking_identifier', 'tracker-b', ['three.invalid', 'four.invalid']),
    ]));
    const [first, second] = source.clusters;
    assert.ok(first);
    assert.ok(second);

    const reviewed = applyCaseRelationshipClusterAdjustments(source, {
      labels: { [first.id]: 'Reviewed campaign' },
      dismissed: [second.id],
      merged: [[first.id, second.id]],
      splitCases: { [first.id]: [first.cases[0]!.id] },
    });

    assert.equal(reviewed.clusters.length, 1);
    assert.equal(reviewed.clusters[0]?.label, 'Reviewed campaign');
    assert.equal(reviewed.clusters[0]?.dismissed, false);
    assert.equal(reviewed.clusters[0]?.cases.length, 3);
    assert.equal(reviewed.clusters[0]?.groups.length, 1);
    assert.match(reviewed.clusters[0]?.limitations[0] ?? '', /manually grouped/iu);
    assert.equal(reviewed.clusters[0]?.sourceClusterIds.length, 2);
    assert.equal(source.clusters[0]?.cases.length, 2, 'source evidence remains unchanged');
  });

  test('exports the bounded reviewed view with explicit limitations', () => {
    const source = buildCaseRelationshipClusters(summary([
      relationship('favicon', 'favicon-a', ['one.invalid', 'two.invalid']),
    ]));
    const exported = buildCaseRelationshipClusterExport(source, {
      labels: {},
      dismissed: [],
      merged: [],
      splitCases: {},
    }, NOW);

    assert.equal(exported.schema, 'whoisleuth.reviewed-relationship-clusters');
    assert.equal(exported.generatedAt, NOW);
    assert.ok(Array.isArray(exported.limitations));
    assert.match(JSON.stringify(exported), /not ownership/iu);
  });
});
