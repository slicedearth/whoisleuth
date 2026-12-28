import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  buildInvestigationCaseRelationships,
  buildCaseRelationships,
  CASE_RELATIONSHIP_QUERY_DEFAULTS,
  CASE_RELATIONSHIP_VERSION,
  caseRelationshipGroupId,
  MAX_CASE_RELATIONSHIP_GROUP_ID_LENGTH,
  MAX_CASE_RELATIONSHIP_GROUPS,
  MAX_CASES_PER_RELATIONSHIP,
  MAX_RELATIONSHIP_CASES,
  filterInvestigationCaseRelationships,
  normalizeCaseRelationshipGroupId,
  normalizeCaseRelationshipQuery,
} from '../frontend/src/lib/analysis/case-relationships.ts';
import {
  buildInvestigationProjection,
  INVESTIGATION_PROJECTION_SCHEMA,
  INVESTIGATION_PROJECTION_VERSION,
} from '../frontend/src/lib/analysis/investigation-projection.ts';
import { CASE_SCHEMA_VERSION } from '../frontend/src/lib/analysis/case-model.ts';
import { compareCaseDomains } from '../frontend/src/lib/analysis/related-case-order.ts';
import { CAMPAIGN_SCHEMA_VERSION } from '../frontend/src/lib/analysis/campaign-model.ts';
import { buildInvestigationLineage } from '../packages/investigation/investigation-lineage.mts';
import { buildRelationshipGraphDocument, buildRelationshipGraphExport } from '../packages/relationships/case-relationship-graph-export.mts';
import { buildCaseRelationshipClusters } from '../packages/relationships/case-relationship-clusters.mts';

const CAPTURED = '2026-07-01T00:00:00.000Z';

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    capturedAt: CAPTURED,
    scanDepth: 'deep',
    inputHostname: null,
    availability: 'registered',
    nameservers: [],
    ...overrides,
  };
}

function caseRecord(id: string, domain: string, evidenceHistory: Record<string, unknown>[] = [snapshot()]) {
  return {
    id,
    domain,
    status: 'reviewing',
    disposition: 'unreviewed',
    source: 'lookup',
    evidenceHistory,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: CAPTURED,
  };
}

function investigationFixture() {
  const historical = (source: string, capturedAt: string, riskScore: number) => snapshot({
    capturedAt,
    firstCapturedAt: capturedAt,
    source,
    nameservers: ['ns.shared.invalid'],
    riskModelVersion: 5,
    riskScore,
  });
  const current = (domain: string) => snapshot({
    inputHostname: `${domain}.invalid`,
    capturedAt: '2026-07-18T00:00:00.000Z',
    source: 'lookup',
    nameservers: ['ns.shared.invalid'],
    riskModelVersion: 5,
    riskScore: 20,
    httpSummaryVersion: 1,
    httpEvidenceStatus: 'success',
    httpFinalOrigin: `https://shared-origin.invalid/${domain}`,
    httpResponseStatus: 200,
  });
  return buildInvestigationProjection({
    cases: {
      version: CASE_SCHEMA_VERSION,
      cases: [
        caseRecord('case-a', 'a.invalid', [historical('import', '2026-07-01T00:00:00.000Z', 10), current('a')]),
        caseRecord('case-b', 'b.invalid', [historical('monitor', '2026-07-02T00:00:00.000Z', 11), current('b')]),
      ],
    },
    campaigns: {
      version: CAMPAIGN_SCHEMA_VERSION,
      campaigns: [{
        id: 'campaign-one',
        name: 'Shared infrastructure review',
        description: '',
        domains: ['a.invalid', 'b.invalid'],
        createdAt: '2026-07-10T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
      }],
    },
  }, { generatedAt: '2026-07-19T00:00:00.000Z' });
}

describe('cross-case relationships', () => {
  test('returns a stable empty versioned result for non-array input', () => {
    assert.deepEqual(buildCaseRelationships(null), {
      version: CASE_RELATIONSHIP_VERSION,
      groups: [],
      truncated: false,
      limitations: [
        'Cross-case relationships compare only the latest compact evidence already stored in this browser and make no new network requests.',
        'Shared infrastructure or destinations are investigation pivots, not proof of common ownership, coordination, intent, or maliciousness.',
        'Older evidence snapshots may contain different observations; this comparison is not a historical campaign reconstruction.',
      ],
    });
  });

  test('validates an observed service hostname against its owning Case before grouping', () => {
    const saved = (observationHostname: string) => snapshot({
      observationHostname, nameservers: ['ns.shared.invalid'],
    });
    const summary = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [saved('login.a.invalid')]),
      caseRecord('case-b', 'b.invalid', [saved('b.invalid')]),
      caseRecord('case-c', 'c.invalid', [saved('notc.invalid')]),
    ]);
    assert.deepEqual(summary.groups.map(group => group.cases.map(item => item.id)), [['case-a', 'case-b']]);
  });

  test('groups exact normalized nameserver sets independent of input order and casing', () => {
    const result = buildCaseRelationships([
      caseRecord('case-a', 'A.INVALID', [snapshot({ nameservers: ['NS2.SHARED.INVALID.', 'ns1.shared.invalid'] })]),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['NS1.SHARED.INVALID.', 'ns2.shared.invalid.'] })]),
    ]);
    assert.equal(result.groups.length, 1);
    assert.equal(requiredValue(result.groups[0]).type, 'nameserver_set');
    assert.equal(requiredValue(result.groups[0]).value, 'ns1.shared.invalid · ns2.shared.invalid');
    assert.deepEqual(requiredValue(result.groups[0]).cases.map((item) => item.domain), ['a.invalid', 'b.invalid']);
  });

  test('numeric domain order is for display, not the retained relationship', () => {
    const result = buildCaseRelationships([10, 1, 2].map(n =>
      caseRecord('case-' + n, 'related-' + n + '.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })])));
    const members = requiredValue(result.groups[0]).cases;
    assert.deepEqual([...members].sort(compareCaseDomains).map(item => item.id), ['case-1', 'case-2', 'case-10']);
    assert.deepEqual(members.map(item => item.id), ['case-1', 'case-10', 'case-2']);
  });

  test('does not group partial or merely overlapping nameserver sets', () => {
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [snapshot({ nameservers: ['ns1.shared.invalid', 'ns2.shared.invalid'] })]),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['ns1.shared.invalid'] })]),
    ]);
    assert.deepEqual(result.groups, []);
  });

  test('groups exact final origins only from comparable deep HTTP evidence', () => {
    const shared = {
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success',
      httpFinalOrigin: 'https://landing.invalid',
      httpResponseStatus: 200,
    };
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [snapshot(shared)]),
      caseRecord('case-b', 'b.invalid', [snapshot({ ...shared, httpEvidenceStatus: 'partial' })]),
      caseRecord('case-c', 'c.invalid', [snapshot({ ...shared, scanDepth: 'fast' })]),
    ]);
    assert.equal(result.groups.length, 1);
    assert.equal(requiredValue(result.groups[0]).type, 'http_final_origin');
    assert.deepEqual(requiredValue(result.groups[0]).cases.map((item) => item.domain), ['a.invalid', 'b.invalid']);
  });

  test('rejects failed, credentialed, and malformed final origins', () => {
    const values = [
      { httpEvidenceStatus: 'failed', httpFinalOrigin: 'https://landing.invalid', httpResponseStatus: 200 },
      { httpEvidenceStatus: 'success', httpFinalOrigin: 'https://user:pass@landing.invalid', httpResponseStatus: 200 },
      { httpEvidenceStatus: 'success', httpFinalOrigin: 'not an origin', httpResponseStatus: 200 },
    ];
    const cases = values.flatMap((value, index) => [
      caseRecord(`a-${index}`, `a${index}.invalid`, [snapshot({ httpSummaryVersion: 1, ...value })]),
      caseRecord(`b-${index}`, `b${index}.invalid`, [snapshot({ httpSummaryVersion: 1, ...value })]),
    ]);
    assert.deepEqual(buildCaseRelationships(cases).groups, []);
  });

  test('compares only the retained origin when an imported summary contains a path', () => {
    const evidence = snapshot({
      httpSummaryVersion: 1,
      httpEvidenceStatus: 'success',
      httpFinalOrigin: 'https://landing.invalid/private/path?token=discarded',
      httpResponseStatus: 200,
    });
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [evidence]),
      caseRecord('case-b', 'b.invalid', [evidence]),
    ]);
    assert.equal(requiredValue(result.groups[0]).value, 'https://landing.invalid');
  });

  test('uses the newest valid snapshot instead of array position', () => {
    const older = snapshot({ capturedAt: '2026-06-01T00:00:00.000Z', nameservers: ['ns.old.invalid'] });
    const newer = snapshot({ capturedAt: '2026-07-01T00:00:00.000Z', nameservers: ['ns.new.invalid'] });
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [newer, older]),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['ns.new.invalid'] })]),
    ]);
    assert.equal(requiredValue(result.groups[0]).value, 'ns.new.invalid');
  });

  test('tied or undated latest evidence never decides a pivot and uncovered Cases remain in the workspace count', () => {
    const shared = snapshot({ nameservers: ['ns.shared.invalid'] });
    const one = caseRecord('case-a', 'a.invalid', [shared]);
    const two = caseRecord('case-b', 'b.invalid', [shared]);
    const empty = caseRecord('case-c', 'c.invalid', []);
    for (const capturedAt of [CAPTURED, 'unknown']) {
      const conflicting = snapshot({ capturedAt, nameservers: ['ns.other.invalid'] });
      for (const history of [[shared, conflicting], [conflicting, shared]]) {
        const ambiguous = caseRecord('case-d', 'd.invalid', history);
        const summary = buildCaseRelationships([one, two, empty, ambiguous]);
        assert.equal(summary.truncated, true);
        const group = requiredValue(summary.groups[0]);
        assert.deepEqual(group.cases.map(item => item.id), ['case-a', 'case-b']);
        assert.equal(group.workspaceCaseCount, 4);
        assert.equal(group.localFrequencyPercent, 100);
        assert.match(group.commonalityExplanation ?? '', /Coverage: 2 of 4 workspace cases/);
        assert.deepEqual(buildCaseRelationships([one, ambiguous]).groups, []);
      }
    }
  });

  test('revalidates malformed case ids, domains, and snapshots at the comparison boundary', () => {
    const valid = caseRecord('case-a', 'a.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]);
    const malformed = [
      caseRecord('bad id', 'b.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
      caseRecord('case-c', 'not a domain', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
      { id: 'case-d', domain: 'd.invalid', evidenceHistory: [{ capturedAt: 'bad', nameservers: ['ns.shared.invalid'] }] },
    ];
    assert.deepEqual(buildCaseRelationships([valid, ...malformed]).groups, []);
  });

  test('refuses over-limit histories and duplicate case identities instead of comparing partial input', () => {
    const oversizedHistory = Array.from({ length: 26 }, (_, index) => snapshot({
      capturedAt: `2026-07-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      nameservers: ['ns.shared.invalid'],
    }));
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', oversizedHistory),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
      caseRecord('case-b', 'duplicate.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
    ]);
    assert.deepEqual(result.groups, []);
    assert.equal(result.truncated, true);
  });

  test('does not mutate source case records', () => {
    const source = [
      caseRecord('case-a', 'a.invalid', [snapshot({ nameservers: ['NS.SHARED.INVALID'] })]),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
    ];
    const before = structuredClone(source);
    buildCaseRelationships(source);
    assert.deepEqual(source, before);
  });

  test('sorts groups deterministically by relationship family then value', () => {
    const commonHttp = { httpSummaryVersion: 1, httpEvidenceStatus: 'success', httpFinalOrigin: 'https://shared.invalid', httpResponseStatus: 200 };
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [snapshot({ nameservers: ['ns.z.invalid'], ...commonHttp })]),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['ns.z.invalid'], ...commonHttp })]),
      caseRecord('case-c', 'c.invalid', [snapshot({ nameservers: ['ns.a.invalid'] })]),
      caseRecord('case-d', 'd.invalid', [snapshot({ nameservers: ['ns.a.invalid'] })]),
    ]);
    assert.deepEqual(result.groups.map((group) => `${group.type}:${group.value}`), [
      'nameserver_set:ns.a.invalid',
      'nameserver_set:ns.z.invalid',
      'http_final_origin:https://shared.invalid',
    ]);
  });

  test('keeps distinct valid long nameserver sets uniquely selectable', () => {
    const shared = Array.from({ length: 11 }, (_, index) => (
      `shared-${String(index).padStart(2, '0')}.${'a'.repeat(63)}.${'b'.repeat(63)}.invalid`
    ));
    const firstSet = [...shared, `zz-a.${'c'.repeat(63)}.${'d'.repeat(63)}.invalid`];
    const secondSet = [...shared, `zz-b.${'c'.repeat(63)}.${'d'.repeat(63)}.invalid`];
    const result = buildCaseRelationships([
      caseRecord('long-a-1', 'long-a-1.invalid', [snapshot({ nameservers: firstSet })]),
      caseRecord('long-a-2', 'long-a-2.invalid', [snapshot({ nameservers: firstSet })]),
      caseRecord('long-b-1', 'long-b-1.invalid', [snapshot({ nameservers: secondSet })]),
      caseRecord('long-b-2', 'long-b-2.invalid', [snapshot({ nameservers: secondSet })]),
    ]);

    assert.equal(result.groups.length, 2);
    assert.ok(result.groups.every((group) => group.value.length > 1_200));
    assert.equal(new Set(result.groups.map(caseRelationshipGroupId)).size, 2);
  });

  test('caps input cases and discloses truncation', () => {
    const cases = Array.from({ length: MAX_RELATIONSHIP_CASES + 1 }, (_, index) => (
      caseRecord(`case-${index}`, `d${index}.invalid`, [snapshot({ nameservers: ['ns.shared.invalid'] })])
    ));
    const result = buildCaseRelationships(cases);
    assert.equal(result.truncated, true);
    assert.equal(requiredValue(result.groups[0]).cases.length, MAX_CASES_PER_RELATIONSHIP);
  });

  test('caps relationship groups after deterministic sorting', () => {
    const cases = [];
    for (let index = 0; index < MAX_CASE_RELATIONSHIP_GROUPS + 1; index += 1) {
      cases.push(
        caseRecord(`a-${index}`, `a${index}.invalid`, [snapshot({ nameservers: [`ns${index}.invalid`] })]),
        caseRecord(`b-${index}`, `b${index}.invalid`, [snapshot({ nameservers: [`ns${index}.invalid`] })]),
      );
    }
    const result = buildCaseRelationships(cases);
    assert.equal(result.groups.length, MAX_CASE_RELATIONSHIP_GROUPS);
    assert.equal(result.truncated, true);
  });
});

describe('projection-backed cross-case relationships', () => {
  test('joins explicit subdomain HTTP observations only to their owning incident through graph, export and cohort', () => {
    const captured = (host: string) => snapshot({ inputHostname: host, observationHostname: host, source: 'lookup',
      httpSummaryVersion: 1, httpEvidenceStatus: 'success', httpResponseStatus: 200, httpFinalOrigin: 'https://shared-origin.invalid' });
    const cases = [caseRecord('case-a', 'a.invalid', [captured('login.a.invalid')]),
      caseRecord('case-b', 'b.invalid', [captured('portal.b.invalid')]),
      caseRecord('case-unrelated', 'a.invalid', [snapshot()])];
    const projected = (values = cases) => buildInvestigationProjection({ cases: { version: CASE_SCHEMA_VERSION, cases: values } }, { generatedAt: CAPTURED });
    const projection = projected(), before = structuredClone(projection);
    const summary = buildInvestigationCaseRelationships(projection);
    const origin = requiredValue(summary.groups.find(group => group.type === 'http_final_origin'));
    assert.deepEqual(origin.cases.map(item => item.id), ['case-a', 'case-b']);
    assert.equal(origin.localOccurrenceCount, 2);
    assert.equal(origin.workspaceCaseCount, 3);
    assert.deepEqual(origin.lineagePaths?.map(path => path.seed.label).sort(), ['login.a.invalid', 'portal.b.invalid']);
    const graph = buildRelationshipGraphDocument(summary, { generatedAt: CAPTURED });
    assert.equal(graph.graph.nodes.filter(node => node.kind === 'case').length, 2);
    assert.equal(graph.graph.edges.length, 2);
    for (const format of ['json', 'graphml', 'gexf'] as const) {
      const output = buildRelationshipGraphExport(summary, { generatedAt: CAPTURED, format }).content;
      assert.match(output, /login\.a\.invalid/u); assert.match(output, /portal\.b\.invalid/u);
      assert.doesNotMatch(output, /case-unrelated/u);
    }
    const cohort = buildCaseRelationshipClusters(summary);
    assert.deepEqual(cohort.clusters[0]?.cases.map(item => item.id), ['case-a', 'case-b']);
    assert.equal(cohort.clusters[0]?.groups[0]?.type, 'http_final_origin');
    assert.deepEqual(buildInvestigationCaseRelationships(projected([...cases].reverse())), summary);
    assert.deepEqual(projection, before);
    const unknown = projected([caseRecord('unknown-a', 'a.invalid', [snapshot({ ...captured('login.a.invalid'), observationHostname: null })]),
      caseRecord('unknown-b', 'b.invalid', [snapshot({ ...captured('portal.b.invalid'), observationHostname: null })])]);
    assert.equal(buildInvestigationCaseRelationships(unknown).groups.length, 0);
    for (const control of ['missing', 'forged-record', 'forged-membership'] as const) {
      const invalid = structuredClone(projection);
      for (const relationship of invalid.relationships.filter(item => item.type === 'domain_reached_http_origin')) {
        if (control === 'missing') relationship.sourceObservationIds = [];
        else for (const id of relationship.sourceObservationIds) {
          const observation = requiredValue(invalid.observations.find(item => item.id === id));
          if (control === 'forged-record') observation.recordId = 'case-unrelated';
          else observation.entityIds = observation.entityIds.filter(id => !invalid.entities.some(item => item.id === id && item.type === 'case'));
        }
      }
      assert.equal(buildInvestigationCaseRelationships(invalid).groups.length, 0, control);
      assert.equal(buildInvestigationLineage(invalid).paths.some(path => ['login.a.invalid', 'portal.b.invalid'].includes(path.seed.label)), false, control);
    }
  });

  test('does not resolve ambiguous source or entity identities by input order', () => {
    for (const prepend of [false, true]) {
      for (const kind of ['entity', 'observation'] as const) {
        const projection = investigationFixture();
        const link = requiredValue(projection.relationships.find(item => item.type === 'domain_uses_nameserver_set'));
        // Restrict this join to a single historical source. An independent
        // second observation could otherwise support the same group.
        link.sourceObservationIds.splice(1);
        assert.ok(buildInvestigationCaseRelationships(projection).groups.some(group => group.type === 'nameserver_set'));
        if (kind === 'observation') {
          const source = requiredValue(projection.observations.find(item => item.id === link.sourceObservationIds[0]));
          const copy = { ...source, recordId: 'other' };
          projection.observations.splice(prepend ? 0 : projection.observations.length, 0, copy);
        } else {
          const entity = requiredValue(projection.entities.find(item => item.id === link.to));
          projection.entities.splice(prepend ? 0 : projection.entities.length, 0, { ...entity, label: 'other' });
        }
        const summary = buildInvestigationCaseRelationships(projection);
        assert.equal(summary.truncated, true);
        assert.ok(!summary.groups.some(group => group.type === 'nameserver_set'));
        assert.ok(summary.groups.some(group => group.type !== 'nameserver_set'));
      }
    }
  });

  test('groups retained historical observations with bounded source provenance and campaign scope', () => {
    const projection = investigationFixture();
    const before = structuredClone(projection);
    const result = buildInvestigationCaseRelationships(projection);
    assert.equal(result.state, 'ready');
    assert.equal(result.projectionVersion, INVESTIGATION_PROJECTION_VERSION);
    assert.equal(result.groups.length, 2);
    const nameservers = result.groups.find((group) => group.type === 'nameserver_set');
    assert.ok(nameservers);
    assert.ok(nameservers.campaigns);
    assert.ok(nameservers.observations);
    assert.ok(result.scopeOptions);
    assert.deepEqual(nameservers.cases.map((item) => item.domain), ['a.invalid', 'b.invalid']);
    assert.equal(nameservers.workspaceCaseCount, 2);
    assert.equal(nameservers.localOccurrenceCount, 2);
    assert.equal(nameservers.localFrequencyPercent, 100);
    assert.equal(nameservers.commonality, 'limited_sample');
    assert.match(nameservers.commonalityExplanation || '', /sample is too small/i);
    assert.deepEqual(nameservers.campaigns.map((item) => item.label), ['Shared infrastructure review']);
    assert.deepEqual(nameservers.sources, ['import', 'lookup', 'monitor']);
    assert.equal(nameservers.firstObservedAt, '2026-07-01T00:00:00.000Z');
    assert.equal(nameservers.lastObservedAt, '2026-07-18T00:00:00.000Z');
    assert.equal(nameservers.complete, null);
    assert.ok(nameservers.observations.every((item) => item.store === 'cases'));
    assert.ok(nameservers.lineagePaths);
    assert.deepEqual(nameservers.lineagePaths.map((path) => path.seed.label), ['a.invalid', 'b.invalid']);
    assert.ok(nameservers.lineagePaths.every((path) => path.scopeDistance === 1));
    assert.ok(nameservers.lineagePaths.every((path) => path.target.label === 'ns.shared.invalid'));
    assert.equal(nameservers.omittedLineagePaths, 0);
    assert.deepEqual(result.scopeOptions.map((item) => item.value), ['case:case-a', 'case:case-b', 'campaign:campaign-one']);
    assert.deepEqual(projection, before);
  });

  test('applies source, time, completeness, type, and case or campaign filters together', () => {
    const summary = buildInvestigationCaseRelationships(investigationFixture());
    const filtered = filterInvestigationCaseRelationships(summary, {
      type: 'nameserver_set',
      source: 'import',
      period: '30d',
      completeness: 'unknown',
      scope: 'campaign:campaign-one',
    });
    assert.equal(filtered.groups.length, 1);
    assert.deepEqual(filtered.filters, {
      type: 'nameserver_set',
      source: 'import',
      period: '30d',
      completeness: 'unknown',
      scope: 'campaign:campaign-one',
    });
    assert.equal(filterInvestigationCaseRelationships(summary, { source: 'not-retained' }).filters.source, 'all');
    assert.equal(filterInvestigationCaseRelationships(summary, { period: 'bad' }).filters.period, 'all');
  });

  test('relative periods require two known clocks and include only the closed interval', () => {
    const summary = buildInvestigationCaseRelationships(investigationFixture());
    const generatedAt = '2026-03-08T00:00:00.000Z';
    const groups = [generatedAt, '2026-03-01T00:00:00Z', '2026-03-08T00:00:01Z', '', '2026-02-30T00:00:00Z',
      '2026-02-28T23:59:59Z'].map((lastObservedAt, i) => ({ ...summary.groups[0]!, entityId: 'group-' + i, lastObservedAt }));
    const select = (clock: string, period: string) => filterInvestigationCaseRelationships({ ...summary, generatedAt: clock, groups }, { period }).groups;
    assert.deepEqual(select(generatedAt, '7d').map(group => group.entityId), ['group-0', 'group-1']);
    assert.deepEqual(select('', '7d'), []);
    assert.equal(select('', 'all').length, groups.length);
  });

  test('normalizes one complete shared query against bounded dynamic options', () => {
    const summary = buildInvestigationCaseRelationships(investigationFixture());
    assert.deepEqual(normalizeCaseRelationshipQuery(summary), CASE_RELATIONSHIP_QUERY_DEFAULTS);
    assert.equal(Object.isFrozen(CASE_RELATIONSHIP_QUERY_DEFAULTS), true);
    assert.deepEqual(normalizeCaseRelationshipQuery(summary, {
      type: 'nameserver_set',
      source: 'monitor',
      period: '7d',
      completeness: 'unknown',
      scope: 'case:case-a',
    }), {
      type: 'nameserver_set',
      source: 'monitor',
      period: '7d',
      completeness: 'unknown',
      scope: 'case:case-a',
    });
    assert.deepEqual(normalizeCaseRelationshipQuery({ ...summary, sources: [], scopeOptions: [] }, {
      type: 'not-a-type',
      source: 'monitor',
      period: 'future',
      completeness: 'certain',
      scope: 'case:case-a',
    }), CASE_RELATIONSHIP_QUERY_DEFAULTS);
  });

  test('builds stable bounded relationship ids and rejects non-contract selections', () => {
    const group = requiredValue(buildInvestigationCaseRelationships(investigationFixture()).groups[0]);
    const first = caseRelationshipGroupId(group);
    const second = caseRelationshipGroupId(structuredClone(group));
    assert.equal(first, second);
    assert.ok(first.length <= MAX_CASE_RELATIONSHIP_GROUP_ID_LENGTH);
    assert.match(first, /^relationship:[a-z0-9]+-[a-z0-9]+$/u);
    assert.equal(normalizeCaseRelationshipGroupId(first), first);
    assert.equal(normalizeCaseRelationshipGroupId(`${first}:extra`), '');
    assert.equal(normalizeCaseRelationshipGroupId('relationship:unsafe value'), '');
    assert.equal(first, caseRelationshipGroupId({ ...group, value: `${group.value}-different` }));
    assert.notEqual(first, caseRelationshipGroupId({ ...group, entityId: `${group.entityId}-different` }));
  });

  test('fails closed when malformed groups cannot receive unique view identities', () => {
    const group = requiredValue(buildInvestigationCaseRelationships(investigationFixture()).groups[0]);
    const duplicateSummary = {
      ...buildInvestigationCaseRelationships(investigationFixture()),
      groups: [group, structuredClone(group)],
    };
    const filtered = filterInvestigationCaseRelationships(duplicateSummary);
    assert.deepEqual(filtered.groups, []);
    assert.equal(filtered.totalRelationships, 2);
    assert.equal(filtered.matchingRelationships, 0);
    assert.equal(filtered.discardedRelationshipCount, 2);
  });

  test('legacy full-value identities remain supported while malformed canonical IDs cannot fall back to labels', () => {
    const summary = buildInvestigationCaseRelationships(investigationFixture());
    const { entityId: _entityId, ...legacy } = requiredValue(summary.groups[0]);
    const id = caseRelationshipGroupId(legacy);
    assert.ok(id);
    assert.equal(id, caseRelationshipGroupId(structuredClone(legacy)));
    assert.notEqual(id, caseRelationshipGroupId({ ...legacy, value: `${legacy.value}-other` }));
    assert.equal(filterInvestigationCaseRelationships({ ...summary, groups: [legacy] }).groups.length, 1);
    for (const entityId of ['', 'bad id', 'bad\nidentity', 'x'.repeat(101)]) {
      const invalid = { ...legacy, entityId };
      assert.equal(caseRelationshipGroupId(invalid), '');
      assert.equal(filterInvestigationCaseRelationships({ ...summary, groups: [invalid] }).groups.length, 0);
    }
  });

  test('reports absent, malformed, and future projection contracts without interpreting them', () => {
    assert.equal(buildInvestigationCaseRelationships(null).state, 'absent');
    assert.equal(buildInvestigationCaseRelationships({ schema: 'wrong', version: 1 }).state, 'invalid');
    const future = buildInvestigationCaseRelationships({
      schema: INVESTIGATION_PROJECTION_SCHEMA,
      version: INVESTIGATION_PROJECTION_VERSION + 1,
    });
    assert.equal(future.state, 'unsupported');
    assert.match(requiredValue(future.limitations[0]), /newer than supported/);
  });

  test('does not treat a historical pivot as current when it falls outside the requested period', () => {
    const projection = buildInvestigationProjection({
      cases: {
        version: CASE_SCHEMA_VERSION,
        cases: [
          caseRecord('old-a', 'old-a.invalid', [snapshot({ capturedAt: '2025-01-01T00:00:00.000Z', nameservers: ['ns.old.invalid'] })]),
          caseRecord('old-b', 'old-b.invalid', [snapshot({ capturedAt: '2025-01-02T00:00:00.000Z', nameservers: ['ns.old.invalid'] })]),
        ],
      },
    }, { generatedAt: '2026-07-19T00:00:00.000Z' });
    const summary = buildInvestigationCaseRelationships(projection);
    assert.equal(summary.groups.length, 1);
    assert.equal(filterInvestigationCaseRelationships(summary, { period: '365d' }).groups.length, 0);
    assert.equal(filterInvestigationCaseRelationships(summary, { period: 'all' }).groups.length, 1);
  });

  test('describes workspace-only commonality without claiming internet rarity', () => {
    const result = buildCaseRelationships([
      caseRecord('case-a', 'a.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
      caseRecord('case-b', 'b.invalid', [snapshot({ nameservers: ['ns.shared.invalid'] })]),
      caseRecord('case-c', 'c.invalid', [snapshot({ nameservers: ['ns.other.invalid'] })]),
      caseRecord('case-d', 'd.invalid', [snapshot({ nameservers: ['ns.other-d.invalid'] })]),
      caseRecord('case-e', 'e.invalid', [snapshot({ nameservers: ['ns.other-e.invalid'] })]),
      caseRecord('case-f', 'f.invalid', [snapshot({ nameservers: ['ns.other-f.invalid'] })]),
      caseRecord('case-g', 'g.invalid', [snapshot({ nameservers: ['ns.other-g.invalid'] })]),
      caseRecord('case-h', 'h.invalid', [snapshot({ nameservers: ['ns.other-h.invalid'] })]),
      caseRecord('case-i', 'i.invalid', [snapshot({ nameservers: ['ns.other-i.invalid'] })]),
      caseRecord('case-j', 'j.invalid', [snapshot({ nameservers: ['ns.other-j.invalid'] })]),
      caseRecord('case-k', 'k.invalid', [snapshot({ nameservers: ['ns.other-k.invalid'] })]),
    ]);
    const relationship = requiredValue(result.groups[0]);
    assert.equal(relationship.commonality, 'focused');
    assert.equal(relationship.localOccurrenceCount, 2);
    assert.equal(relationship.workspaceCaseCount, 11);
    assert.doesNotMatch(relationship.commonalityExplanation || '', /rare on the internet/i);
  });

  test('HTTP commonality counts observed origins, not unrelated Fast cases, in both summaries', () => {
    const observed = (host: string, origin: string) => caseRecord(`case-${host}`, `${host}.invalid`, [
      snapshot({ inputHostname: `${host}.invalid`, observationHostname: `${host}.invalid`, source: 'lookup',
        httpSummaryVersion: 1, httpEvidenceStatus: 'success', httpResponseStatus: 200, httpFinalOrigin: origin }),
    ]);
    const shared = [observed('alpha', 'https://shared.invalid'), observed('beta', 'https://shared.invalid')];
    const fast = Array.from({ length: 9 }, (_, i) => caseRecord(`case-fast-${i}`, `fast-${i}.invalid`, [
      snapshot({ source: 'lookup', scanDepth: 'fast', nameservers: ['ns.other.invalid'] }),
    ]));
    for (const cases of [shared, [...shared, ...fast], [...shared, ...fast, observed('gamma', 'https://other.invalid')]]) {
      const projected = buildInvestigationProjection({ cases: { version: CASE_SCHEMA_VERSION, cases } }, { generatedAt: CAPTURED });
      for (const summary of [buildCaseRelationships(cases), buildInvestigationCaseRelationships(projected)]) {
        const group = requiredValue(summary.groups.find(item => item.type === 'http_final_origin'));
        const eligible = cases.length === 12 ? 3 : 2;
        assert.equal(group.workspaceCaseCount, cases.length);
        assert.equal(group.localOccurrenceCount, 2);
        assert.equal(group.localFrequencyPercent, eligible === 3 ? 66.7 : 100);
        assert.equal(group.commonality, eligible === 3 ? 'widespread' : 'limited_sample');
        assert.ok(group.commonalityExplanation?.includes(`2 of ${eligible} comparable local cases`));
        assert.ok(group.commonalityExplanation?.includes(`Coverage: ${eligible} of ${cases.length} workspace cases`));
      }
    }
  });

  test('marks a group and summary partial when referenced provenance is unavailable', () => {
    const projection = investigationFixture();
    const relationship = projection.relationships.find((item) => item.type === 'domain_uses_nameserver_set');
    assert.ok(relationship);
    relationship.sourceObservationIds.push('observation:missing');
    const summary = buildInvestigationCaseRelationships(projection);
    const nameservers = summary.groups.find((group) => group.type === 'nameserver_set');
    assert.ok(nameservers);
    assert.equal(nameservers.truncated, true);
    assert.equal(summary.truncated, true);
    assert.equal(filterInvestigationCaseRelationships(summary, { completeness: 'partial' }).groups.length, 1);
  });
});
