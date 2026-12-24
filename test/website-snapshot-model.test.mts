import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';

import {
  MAX_WEBSITE_SNAPSHOTS,
  MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN,
  WEBSITE_SNAPSHOT_SCHEMA,
  WEBSITE_SNAPSHOT_SCHEMA_VERSION,
  buildWebsiteSnapshotExport,
  compareWebsiteSnapshots,
  deleteWebsiteSnapshot,
  mergeWebsiteSnapshots,
  normalizeWebsiteProfileSnapshot,
  normalizeWebsiteSnapshotStore,
  saveWebsiteSnapshot,
  serializeWebsiteSnapshotStore,
  websiteSnapshotFieldComplete,
} from '../frontend/src/lib/analysis/website-snapshot-model.ts';

const EARLIER = '2026-07-27T02:00:00.000Z';
const LATER = '2026-07-28T02:00:00.000Z';

function snapshot(
  id: string,
  observedAt = EARLIER,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    domain: 'snapshot.invalid',
    observedAt,
    savedAt: observedAt,
    complete: true,
    truncated: false,
    profileProvenance: {
      technology: { version: 11, state: 'known' },
      securityPosture: { version: 2, state: 'known' },
      pageFingerprint: { version: 1, state: 'known' },
    },
    technologies: [{ id: 'cms-one', name: 'CMS One', category: 'cms', confidence: 'high', roles: ['application_platform'], raw: 'excluded' }],
    posture: [{ id: 'https', state: 'observed', explanation: 'excluded' }],
    identity: {
      normalizedHtml: 'a'.repeat(64),
      visibleText: 'b'.repeat(64),
      domStructure: null,
      formStructure: null,
      resourceHosts: null,
      trackingIdentifiers: null,
      faviconHash: null,
      rawHtml: '<html>excluded</html>',
    },
    identityValues: {
      resourceHosts: ['assets.snapshot.invalid'],
      trackingIdentifiers: [{ type: 'analytics', value: 'TRACK-1' }],
      formActionOrigins: ['https://forms.snapshot.invalid'],
      rawAction: 'excluded',
    },
    sources: [{ source: 'page', state: 'success', response: 'excluded' }],
    dependencies: [{ recordType: 'CNAME', target: 'service.example.net', state: 'active', qualification: 'inconclusive', serviceFamily: 'Hosted service', raw: 'excluded' }],
    certificate: {
      fingerprintSha256: 'c'.repeat(64),
      spkiFingerprintSha256: 'd'.repeat(64),
      subject: 'snapshot.invalid',
      issuer: 'Fixture issuing authority',
      serialNumber: '00a1',
      validFrom: EARLIER,
      validTo: LATER,
      authorized: true,
      hostnameMatches: true,
      validity: 'valid',
      complete: true,
      truncated: false,
      rawCertificate: 'excluded',
    },
    rawWhois: 'excluded',
    ...overrides,
  };
}

describe('website profile snapshots', () => {
  test('manual comparisons need distinct records and a strictly later source observation', () => {
    const first = snapshot('first');
    for (const [left, right] of [
      [first, first],
      [first, snapshot('first', LATER)],
      [first, snapshot('another', EARLIER, { savedAt: LATER, technologies: [] })],
      [snapshot('later', LATER), first],
    ] as const) {
      const result = compareWebsiteSnapshots(left, right);
      assert.equal(result.compatible, false);
      assert.deepEqual(result.changes.map(change => change.state), ['incomparable']);
      assert.deepEqual(result.dependencyTransitions, []);
    }
    const delayed = snapshot('delayed', EARLIER, { savedAt: '2026-08-01T00:00:00.000Z' });
    assert.equal(compareWebsiteSnapshots(delayed, snapshot('later', LATER)).compatible, true);
  });

  test('full or clipped technology sets cannot prove absence across export and reload', () => {
    const technologies = Array.from({ length: 41 }, (_, i) => ({ id: `cms-${i}`, name: `CMS ${i}` }));
    for (const length of [39, 40, 41]) {
      const list = technologies.slice(0, length);
      for (const reverse of [false, true]) {
        const first = snapshot('one', EARLIER, { technologies: reverse ? [...list].reverse() : list });
        const second = snapshot('two', LATER, { technologies: reverse ? list : [...list].reverse() });
        const incoming = { schema: WEBSITE_SNAPSHOT_SCHEMA, version: WEBSITE_SNAPSHOT_SCHEMA_VERSION, snapshots: [first, second] };
        const { snapshots } = mergeWebsiteSnapshots([], incoming);
        const restored = normalizeWebsiteSnapshotStore(JSON.parse(serializeWebsiteSnapshotStore(snapshots))).snapshots;
        assert.deepEqual(restored, snapshots);
        for (const item of restored) {
          assert.equal(item.technologies.length, Math.min(length, 40));
          assert.equal(websiteSnapshotFieldComplete(item, 'technology'), length < 40);
          if (length > 40) assert.equal(item.complete, false);
          assert.equal(item.truncated, length > 40);
        }
        const result = compareWebsiteSnapshots(restored[1], restored[0]);
        assert.equal(result.complete, length < 40);
        assert.equal(result.changes.length, length === 41 ? 2 : 0);
        assert.ok(result.changes.every(change => change.state === 'incomparable'));
      }
    }
    for (const version of [4, 5, 6]) {
      const retained = normalizeWebsiteSnapshotStore({ schema: WEBSITE_SNAPSHOT_SCHEMA, version,
        snapshots: [snapshot('history', EARLIER, { technologies: technologies.slice(0, 40) })] }).snapshots[0]!;
      assert.equal(websiteSnapshotFieldComplete(retained, 'technology'), false);
      assert.equal(retained.truncated, false, 'Historical clipping is possible, not known.');
    }
  });

  test('rejected collection members cannot become additions or removals after import and reload', () => {
    const original = snapshot('first');
    const malformed: Array<[string, Record<string, unknown>]> = [
      ['technology.cms-one', { technologies: [{ id: 'cms-one', name: 'x'.repeat(121) }] }],
      ['technology.cms-one', { technologies: 'invalid' }],
      ['posture.https', { posture: [{ id: 'https' }] }],
      ['source.page', { sources: [{ source: 'page', state: '' }] }],
      ['dependency.CNAME:service.example.net', { dependencies: [{ ...original.dependencies[0], state: 'invalid' }] }],
      ['identityValues.resourceHosts.assets.snapshot.invalid', { identityValues: { resourceHosts: ['not a host'] } }],
      ['identityValues.trackingIdentifiers.analytics:TRACK-1', { identityValues: { trackingIdentifiers: [null] } }],
      ['identityValues.formActionOrigins.https://forms.snapshot.invalid', { identityValues: { formActionOrigins: ['https://forms.snapshot.invalid/path'] } }],
    ];
    for (const [field, invalid] of malformed) {
      for (const earlier of [false, true]) {
        const first = snapshot('first', EARLIER, earlier ? invalid : {});
        const second = snapshot('second', LATER, earlier ? {} : invalid);
        const imported = mergeWebsiteSnapshots([], [first, second]);
        const { snapshots } = normalizeWebsiteSnapshotStore(JSON.parse(serializeWebsiteSnapshotStore(imported.snapshots)));
        const partial = snapshots[earlier ? 1 : 0]!;
        assert.equal(partial.complete, false);
        assert.equal(partial.truncated, true);
        const result = compareWebsiteSnapshots(snapshots[1], snapshots[0]);
        assert.equal(result.complete, false);
        assert.equal(result.changes.find(change => change.field === field)?.state, 'incomparable', field);
        assert.deepEqual(result.dependencyTransitions, []);
      }
    }
  });

  test('contradictory nested keys remain incomparable in either order without rewriting retained evidence', () => {
    const first = normalizeWebsiteProfileSnapshot(snapshot('first'))!;
    const second = normalizeWebsiteProfileSnapshot(snapshot('second', LATER))!;
    const conflicting = {
      technologies: [first.technologies[0]!, { ...first.technologies[0]!, name: 'Another CMS' }],
      posture: [first.posture[0]!, { id: 'https', state: 'not_observed' }],
      dependencies: [first.dependencies[0]!, { ...first.dependencies[0]!, state: 'unresolved' }],
    };
    for (const earlier of [false, true]) {
      for (const reverse of [false, true]) {
        const values = structuredClone(conflicting);
        if (reverse) for (const list of Object.values(values)) list.reverse();
        const snapshots = [earlier ? second : { ...second, ...values }, earlier ? { ...first, ...values } : first];
        const bytes = JSON.stringify({ schema: WEBSITE_SNAPSHOT_SCHEMA, version: WEBSITE_SNAPSHOT_SCHEMA_VERSION, snapshots });
        const imported = mergeWebsiteSnapshots([], JSON.parse(bytes));
        assert.equal(serializeWebsiteSnapshotStore(imported.snapshots), bytes);
        const restored = normalizeWebsiteSnapshotStore(JSON.parse(bytes)).snapshots;
        const result = compareWebsiteSnapshots(restored[1], restored[0]);
        assert.equal(result.complete, false);
        assert.deepEqual(result.changes.map(change => [change.field, change.state]), [
          ['technology.cms-one', 'incomparable'], ['posture.https', 'incomparable'],
          ['dependency.CNAME:service.example.net', 'incomparable'],
        ]);
        assert.deepEqual(result.dependencyTransitions, []);
      }
    }
    const identical = compareWebsiteSnapshots(first, {
      ...second, technologies: [...first.technologies, ...first.technologies],
      posture: [...first.posture, ...first.posture], dependencies: [...first.dependencies, ...first.dependencies],
    });
    assert.equal(identical.complete, true);
    assert.deepEqual(identical.changes, []);
  });

  test('a conflict beyond the dependency limit cannot create a directional transition', () => {
    const first = snapshot('first');
    const active = first.dependencies[0]!;
    const unresolved = { ...active, state: 'unresolved' };
    const others = Array.from({ length: 19 }, (_, i) => ({ ...active, target: `other-${i}.example` }));
    for (const dependencies of [[active, ...others, unresolved], [unresolved, ...others, active]]) {
      const store = mergeWebsiteSnapshots([], [first, snapshot('last', LATER, { dependencies })]);
      const { snapshots } = normalizeWebsiteSnapshotStore(JSON.parse(serializeWebsiteSnapshotStore(store.snapshots)));
      const result = compareWebsiteSnapshots(snapshots[1], snapshots[0]);
      assert.equal(result.complete, false);
      assert.ok(result.changes.every(change => change.state === 'incomparable'));
      assert.deepEqual(result.dependencyTransitions, []);
    }
    const control = compareWebsiteSnapshots(first, snapshot('last', LATER, { dependencies: [unresolved] }));
    assert.deepEqual(control.dependencyTransitions.map(change => change.state), ['active_to_unresolved']);
  });

  test('legacy full sets, tied save times and inconsistent flags preserve the verified store bytes', () => {
    const first = normalizeWebsiteProfileSnapshot(snapshot('z-first'))!;
    const dependencies = Array.from({ length: 20 }, (_, index) => ({
      ...first.dependencies[0]!, target: `ns${index}.example`,
    }));
    const historical = { schema: WEBSITE_SNAPSHOT_SCHEMA, version: 6, snapshots: [
      { ...first, dependencies }, { ...first, id: 'a-second', complete: true, truncated: true },
    ] };
    const bytes = JSON.stringify(historical);
    const restored = normalizeWebsiteSnapshotStore(JSON.parse(bytes));
    assert.equal(serializeWebsiteSnapshotStore(restored.snapshots), bytes);
    assert.equal(websiteSnapshotFieldComplete(restored.snapshots[0]!, 'dependency.CNAME'), false);
    assert.equal(websiteSnapshotFieldComplete(restored.snapshots[0]!, 'technology'), true);
    assert.equal(websiteSnapshotFieldComplete(restored.snapshots[1]!, 'technology'), false);
  });

  test('binding and ordering conflicts are atomic even behind a capacity boundary', () => {
    const original = snapshot('original', LATER);
    const local = normalizeWebsiteSnapshotStore([original]);
    const bytes = serializeWebsiteSnapshotStore(local);
    const other = snapshot('other', LATER);
    for (const conflict of [
      { ...original, domain: 'unrelated.invalid' },
      { ...original, webObservationMode: 'selected_url' },
      { ...original, observedAt: EARLIER },
      { ...original, savedAt: EARLIER },
    ]) {
      assert.throws(() => saveWebsiteSnapshot(local, conflict), /different domain|older website snapshot/u);
      for (const records of [[other, conflict], [conflict, other]]) {
        assert.throws(() => mergeWebsiteSnapshots(local, records), /different domain|older website snapshot/u);
        assert.equal(serializeWebsiteSnapshotStore(local), bytes);
      }
    }
    const older = snapshot('duplicate');
    const newer = snapshot('duplicate', LATER);
    const filler = Array.from({ length: MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN }, (_, i) => snapshot(`filler-${i}`, LATER));
    for (const records of [[older, ...filler, newer], [newer, ...filler, older], [newer, { ...newer, technologies: [] }]]) {
      assert.throws(() => mergeWebsiteSnapshots(local, records), /Conflicting records/u);
      assert.throws(() => normalizeWebsiteSnapshotStore(records), /Conflicting records/u);
      assert.equal(serializeWebsiteSnapshotStore(local), bytes);
    }
    const duplicate = mergeWebsiteSnapshots(local, [newer, newer]);
    assert.equal(duplicate.added, 1);
    assert.equal(duplicate.skipped, 1);
    assert.match(duplicate.reason, /duplicate/u);
    assert.equal(saveWebsiteSnapshot([older], newer)[0]?.observedAt, LATER);
  });

  test('same-clock conflicts cannot overwrite a stored ID across separate imports or saves', () => {
    const first = snapshot('shared');
    const second = { ...first, technologies: [] };
    for (const [original, conflict] of [[first, second], [second, first]] as const) {
      const local = mergeWebsiteSnapshots([], [original]).snapshots;
      const bytes = serializeWebsiteSnapshotStore(local);
      for (const incoming of [[snapshot('other'), conflict], [conflict, snapshot('other')]]) {
        assert.throws(() => mergeWebsiteSnapshots(local, incoming), /Conflicting records/u);
      }
      assert.throws(() => saveWebsiteSnapshot(local, conflict), /Conflicting records/u);
      assert.equal(serializeWebsiteSnapshotStore(local), bytes);
      assert.equal(serializeWebsiteSnapshotStore(mergeWebsiteSnapshots(local, [original]).snapshots), bytes);
      assert.equal(serializeWebsiteSnapshotStore(saveWebsiteSnapshot(local, original)), bytes);
      const updated = mergeWebsiteSnapshots(local, [{ ...conflict, observedAt: LATER, savedAt: LATER }]);
      assert.equal(updated.updated, 1);
      assert.equal(updated.snapshots[0]!.technologies.length, conflict.technologies.length);
    }
  });

  test('saving fails before a candidate can be silently dropped by retention', () => {
    for (const global of [false, true]) {
      const limit = global ? MAX_WEBSITE_SNAPSHOTS : MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN;
      const local = Array.from({ length: limit }, (_, index) =>
        snapshot(`local-${index}`, LATER, global ? { domain: `site-${index}.example` } : {}));
      const bytes = serializeWebsiteSnapshotStore(local);
      assert.throws(() => saveWebsiteSnapshot(local, snapshot('delayed')), /Newer snapshots.*clock/u);
      assert.equal(serializeWebsiteSnapshotStore(local), bytes);
      const retained = saveWebsiteSnapshot(local, snapshot('latest', '2026-07-29T02:00:00.000Z'));
      assert.equal(retained.length, limit);
      assert.equal(retained[0]!.id, 'latest');
      assert.ok(saveWebsiteSnapshot(local.slice(1), snapshot('delayed')).some(item => item.id === 'delayed'));
    }
  });

  test('snapshot imports never evict local records at per-domain or total capacity', () => {
    for (const globalCapacity of [false, true]) {
      const local = normalizeWebsiteSnapshotStore(Array.from({ length: globalCapacity ? MAX_WEBSITE_SNAPSHOTS : MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN }, (_, index) =>
        snapshot(`local-${index}`, EARLIER, globalCapacity ? { domain: `site-${index}.example` } : {}))).snapshots;
      const before = structuredClone(local);
      const incoming = buildWebsiteSnapshotExport([
        snapshot('new', LATER, globalCapacity ? { domain: 'new.example' } : {}),
        { ...local[0]!, savedAt: LATER },
      ], LATER);
      const result = mergeWebsiteSnapshots(local, incoming);
      assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 0, updated: 1, skipped: 1 });
      assert.deepEqual(new Set(result.snapshots.map(item => item.id)), new Set(local.map(item => item.id)));
      assert.equal(result.snapshots.find(item => item.id === local[0]!.id)!.savedAt, LATER);
      assert.match(result.reason, /1 imported.*capacity.*preserved/u);
      assert.deepEqual(local, before);
    }
    const oneDomain = Array.from({ length: MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN }, (_, index) => snapshot(`local-${index}`));
    const control = mergeWebsiteSnapshots(oneDomain, buildWebsiteSnapshotExport([snapshot('other', LATER, { domain: 'other.example' })]));
    assert.equal(control.added, 1);
    assert.equal(control.skipped, 0);
    assert.equal(control.snapshots.length, MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN + 1);
  });

  test('parser changes and unknown versions cannot become page changes or absence', () => {
    const old = snapshot('old');
    for (const version of [2, null, 999]) {
      const current = snapshot('current', LATER, {
        profileProvenance: { ...old.profileProvenance, pageFingerprint: { version, state: 'known' } },
        identity: { ...old.identity, normalizedHtml: 'c'.repeat(64) },
        identityValues: { resourceHosts: [], trackingIdentifiers: [], formActionOrigins: [] },
      });
      const compared = compareWebsiteSnapshots(old, current);
      assert.equal(compared.complete, false);
      assert.equal(compared.changes.some((change) => change.field === 'identity.normalizedHtml'), false);
      assert.equal(compared.changes.some((change) => change.field.startsWith('identityValues.')), false);
      assert.ok(compared.changes.some((change) => change.field === 'identity.profileVersion' && change.state === 'incomparable'));
    }
  });

  test('normalizes only the bounded curated evidence contract', () => {
    const normalized = normalizeWebsiteProfileSnapshot(snapshot('snapshot-one', EARLIER, { identityValues: {
      resourceHosts: ['assets.snapshot.invalid', 'not a host'],
      trackingIdentifiers: [{ type: 'analytics', value: 'TRACK-1' }, { type: 'invalid!', value: 'drop' }],
      formActionOrigins: ['https://forms.snapshot.invalid', 'https://forms.snapshot.invalid/path?secret=1'],
      rawAction: 'excluded',
    } }));

    assert.ok(normalized);
    assert.equal(normalized.complete, false);
    assert.equal(normalized.truncated, true);
    assert.equal(normalized.domain, 'snapshot.invalid');
    assert.deepEqual(normalized.technologies, [{
      id: 'cms-one',
      name: 'CMS One',
      category: 'cms',
      confidence: 'high',
      roles: ['application_platform'],
    }]);
    assert.deepEqual(normalized.posture, [{ id: 'https', state: 'observed' }]);
    assert.deepEqual(normalized.sources, [{ source: 'page', state: 'success' }]);
    assert.deepEqual(normalized.dependencies, [{ recordType: 'CNAME', target: 'service.example.net', state: 'active', qualification: 'inconclusive', serviceFamily: 'Hosted service' }]);
    assert.deepEqual(normalized.identityValues, {
      resourceHosts: ['assets.snapshot.invalid'],
      trackingIdentifiers: [{ type: 'analytics', value: 'TRACK-1' }],
      formActionOrigins: ['https://forms.snapshot.invalid'],
    });
    assert.deepEqual(normalized.certificate, {
      observationVersion: 1,
      source: 'tls',
      collectionDepth: 'deep',
      fingerprintSha256: 'c'.repeat(64),
      spkiFingerprintSha256: 'd'.repeat(64),
      subject: 'snapshot.invalid',
      issuer: 'Fixture issuing authority',
      serialNumber: '00a1',
      validFrom: EARLIER,
      validTo: LATER,
      authorized: true,
      hostnameMatches: true,
      validity: 'valid',
      complete: true,
      truncated: false,
    });
    assert.equal(JSON.stringify(normalized).includes('rawWhois'), false);
    assert.equal(JSON.stringify(normalized).includes('rawHtml'), false);
    assert.equal(JSON.stringify(normalized).includes('response'), false);
  });

  test('selected-page snapshots retain scope without turning web differences into same-page changes', () => {
    const before = snapshot('earlier');
    const after = snapshot('later', LATER, { webObservationMode: 'selected_url', technologies: [], identity: {},
      requestUrl: 'https://snapshot.invalid/selected/path?item=private-example' });
    const normalized = normalizeWebsiteProfileSnapshot(after);
    assert.equal(normalized?.webObservationMode, 'selected_url');
    assert.equal(normalizeWebsiteProfileSnapshot(after, 5)?.webObservationMode, undefined);
    assert.equal(normalizeWebsiteProfileSnapshot({ ...after, webObservationMode: 'invalid' }), null);
    const comparison = compareWebsiteSnapshots(before, after);
    assert.equal(comparison.complete, false);
    assert.ok(comparison.changes.some((change) => change.field === 'web.collectionTarget' && change.state === 'incomparable'));
    const webChanges = comparison.changes.filter((change) => change.field.startsWith('technology.') || change.field.startsWith('identity.'));
    assert.ok(webChanges.length > 0);
    assert.ok(webChanges.every((change) => change.state === 'incomparable'));
    assert.doesNotMatch(JSON.stringify(normalized), /selected\/path|private-example/);
  });

  test('compares compatible observations without inferring compromise', () => {
    const result = compareWebsiteSnapshots(
      snapshot('snapshot-one'),
      snapshot('snapshot-two', LATER, {
        technologies: [{ id: 'commerce-one', name: 'Commerce One', category: 'commerce', confidence: 'medium', roles: ['application_platform'] }],
        posture: [{ id: 'https', state: 'not_observed' }],
        sources: [{ source: 'page', state: 'partial' }],
        dependencies: [{ recordType: 'CNAME', target: 'service.example.net', state: 'unresolved', qualification: 'known_deprovision_pattern', serviceFamily: 'Hosted service' }],
        identity: {
          normalizedHtml: 'c'.repeat(64),
          visibleText: null,
          domStructure: null,
          formStructure: null,
          resourceHosts: null,
          trackingIdentifiers: null,
          faviconHash: null,
        },
        identityValues: {
          resourceHosts: ['new.snapshot.invalid'],
          trackingIdentifiers: [],
          formActionOrigins: [],
        },
        certificate: {
          fingerprintSha256: 'e'.repeat(64),
          spkiFingerprintSha256: 'f'.repeat(64),
          subject: 'snapshot.invalid',
          issuer: 'Replacement fixture authority',
          serialNumber: '00a2',
          validFrom: EARLIER,
          validTo: LATER,
          authorized: true,
          hostnameMatches: true,
          validity: 'valid',
          complete: true,
          truncated: false,
        },
      }),
    );

    assert.equal(result.compatible, true);
    assert.ok(result.changes.some((change) => change.field === 'technology.cms-one' && change.state === 'removed'));
    assert.ok(result.changes.some((change) => change.field === 'technology.commerce-one' && change.state === 'added'));
    assert.ok(result.changes.some((change) => change.field === 'posture.https' && change.state === 'changed'));
    assert.ok(result.changes.some((change) => change.field === 'source.page' && change.state === 'changed'));
    assert.equal(result.dependencyTransitions[0]?.state, 'active_to_deprovision_cue');
    assert.match(result.dependencyTransitions[0]?.detail ?? '', /does not establish claimability/u);
    assert.ok(result.changes.some((change) => change.field === 'identity.visibleText' && change.state === 'unavailable'));
    assert.ok(result.changes.some((change) => change.field === 'identityValues.resourceHosts.assets.snapshot.invalid' && change.state === 'removed'));
    assert.ok(result.changes.some((change) => change.field === 'certificate.fingerprintSha256' && change.state === 'changed'));
    assert.ok(result.changes.some((change) => change.field === 'certificate.issuer' && change.state === 'changed'));
  });

  test('reports different domains and collection completeness as incomparable', () => {
    const differentDomain = compareWebsiteSnapshots(
      snapshot('snapshot-one'),
      snapshot('snapshot-two', LATER, { domain: 'other.invalid' }),
    );
    assert.equal(differentDomain.compatible, false);
    assert.equal(differentDomain.changes[0]?.state, 'incomparable');

    const partial = compareWebsiteSnapshots(
      snapshot('snapshot-one'),
      snapshot('snapshot-two', LATER, { complete: false, truncated: true }),
    );
    assert.ok(partial.changes.some((change) => change.field === 'completeness' && change.state === 'incomparable'));
  });

  test('does not infer removals from an incomplete later website family', () => {
    const comparison = compareWebsiteSnapshots(
      snapshot('snapshot-one'),
      snapshot('snapshot-two', LATER, {
        complete: false,
        truncated: true,
        technologies: [],
        identityValues: {
          resourceHosts: [],
          trackingIdentifiers: [],
          formActionOrigins: [],
        },
        dependencies: [],
        sources: [{ source: 'http', state: 'partial' }, { source: 'dns', state: 'partial' }],
      }),
    );
    assert.equal(comparison.compatible, true);
    assert.equal(comparison.complete, false);
    for (const field of [
      'technology.cms-one',
      'identityValues.resourceHosts.assets.snapshot.invalid',
      'dependency.CNAME:service.example.net',
    ]) {
      assert.equal(comparison.changes.find((change) => change.field === field)?.state, 'incomparable');
    }
    assert.equal(comparison.changes.some((change) => !change.field.startsWith('source.') && change.state === 'removed'), false);
    assert.equal(comparison.dependencyTransitions.some((transition) => transition.state === 'removed'), false);
  });

  test('enforces global and per-domain retention caps and supports explicit deletion', () => {
    let retained: unknown = [];
    for (let index = 0; index < MAX_WEBSITE_SNAPSHOTS + 20; index += 1) {
      const day = String((index % 28) + 1).padStart(2, '0');
      retained = saveWebsiteSnapshot(retained, snapshot(`snapshot-${index}`, `2026-06-${day}T02:00:00.000Z`, {
        domain: `snapshot-${index % 8}.invalid`,
      }));
    }
    const normalized = normalizeWebsiteSnapshotStore(retained);
    assert.ok(normalized.snapshots.length <= MAX_WEBSITE_SNAPSHOTS);
    assert.ok([...new Set(normalized.snapshots.map((item) => item.domain))]
      .every((domain) => normalized.snapshots.filter((item) => item.domain === domain).length <= 12));

    const first = normalized.snapshots[0];
    assert.ok(first);
    assert.equal(deleteWebsiteSnapshot(normalized, first.id).some((item) => item.id === first.id), false);
    assert.doesNotThrow(() => serializeWebsiteSnapshotStore(normalized));
  });

  test('merges import records non-destructively and refuses future schemas', () => {
    const local = [snapshot('snapshot-one')];
    const incoming = buildWebsiteSnapshotExport([
      snapshot('snapshot-one', LATER),
      snapshot('snapshot-two', LATER),
    ], LATER);
    const result = mergeWebsiteSnapshots(local, incoming);

    assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, {
      added: 1,
      updated: 1,
      skipped: 0,
    });
    assert.equal(result.snapshots.length, 2);
    assert.throws(
      () => normalizeWebsiteSnapshotStore({
        schema: WEBSITE_SNAPSHOT_SCHEMA,
        version: WEBSITE_SNAPSHOT_SCHEMA_VERSION + 1,
        snapshots: [],
      }),
      /newer schema/,
    );
  });

  test('migrates exact public v4 and v5 fixtures without inventing detector provenance', () => {
    const publicV4 = JSON.parse(readFileSync(new URL('./fixtures/website-snapshot-v4.json', import.meta.url), 'utf8'));
    const publicV5 = JSON.parse(readFileSync(new URL('./fixtures/website-snapshot-v5-migrated.json', import.meta.url), 'utf8'));
    const expectedCurrent = {
      ...publicV5, version: WEBSITE_SNAPSHOT_SCHEMA_VERSION,
      snapshots: publicV5.snapshots.map((snapshot: Record<string, unknown>) => ({
        ...snapshot, profileProvenance: {
          ...(snapshot.profileProvenance as Record<string, unknown>),
          pageFingerprint: { version: 1, state: 'known' },
        },
      })),
    };
    const migrated = normalizeWebsiteSnapshotStore(publicV4);

    assert.deepEqual(migrated, expectedCurrent);
    assert.deepEqual(normalizeWebsiteSnapshotStore(publicV5), expectedCurrent);
    assert.deepEqual(JSON.parse(serializeWebsiteSnapshotStore(publicV4)), expectedCurrent);
    assert.deepEqual(normalizeWebsiteSnapshotStore(migrated), expectedCurrent);

    const legacy = migrated.snapshots[0];
    assert.ok(legacy);
    const current = snapshot('current-snapshot', '2026-08-30T00:00:00.000Z', {
      domain: 'snapshot.example',
      technologies: [],
      posture: [],
    });
    const comparison = compareWebsiteSnapshots(legacy, current);
    assert.equal(comparison.compatible, true);
    assert.deepEqual(comparison.profileComparability, {
      technology: 'legacy_unknown',
      securityPosture: 'legacy_unknown',
      pageFingerprint: 'comparable',
    });
    assert.equal(comparison.changes.some((change) => change.field.startsWith('technology.')
      && change.field !== 'technology.profileVersion'), false);
    assert.equal(comparison.changes.some((change) => change.field.startsWith('posture.')
      && change.field !== 'posture.profileVersion'), false);
  });

  test('separates detector-version changes from target-observation changes', () => {
    const before = snapshot('snapshot-one');
    const after = snapshot('snapshot-two', LATER, {
      profileProvenance: {
        technology: { version: 12, state: 'known' },
        securityPosture: { version: 3, state: 'known' },
        pageFingerprint: { version: 1, state: 'known' },
      },
      technologies: [],
      posture: [],
    });
    const comparison = compareWebsiteSnapshots(before, after);
    assert.deepEqual(comparison.profileComparability, {
      technology: 'detector_changed',
      securityPosture: 'detector_changed',
      pageFingerprint: 'comparable',
    });
    assert.ok(comparison.changes.some((change) => change.field === 'technology.profileVersion'
      && change.state === 'changed'));
    assert.ok(comparison.changes.some((change) => change.field === 'posture.profileVersion'
      && change.state === 'changed'));
    assert.equal(comparison.changes.some((change) => change.field === 'technology.cms-one'), false);
    assert.equal(comparison.changes.some((change) => change.field === 'posture.https'), false);
  });

  test('rejects reader-only versions without partial interpretation', () => {
    for (const version of [1, 2, 3]) {
      const unsupported = { schema: WEBSITE_SNAPSHOT_SCHEMA, version, snapshots: [snapshot('private-snapshot')] };
      const before = structuredClone(unsupported);
      assert.throws(() => normalizeWebsiteSnapshotStore(unsupported), /unsupported schema/u);
      assert.deepEqual(unsupported, before);
    }
  });
});
