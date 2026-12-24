import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { classifyQuery } from '../lib/classify.mts';
import { lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { resolveRegistrarIanaId } from '../lib/registrar-standing-contract.mts';

import {
  PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION,
  SAVED_LOOKUP_SCHEMA_VERSION,
  SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS,
  buildCliLookupDocument,
  parseSavedLookupDocument,
  serializeCliLookupDocument,
} from '../cli/saved-lookup.mts';
import { loadCliLookupV1Fixture } from './cli-lookup-v1-fixture.mts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';
import { buildFixtureRegistrarStanding as buildRegistrarStanding } from './registrar-standing-fixture.mts';

describe('saved Lookup compatibility', () => {
  test('standing remains verifiable but cannot follow a scalar for an unrelated domain or an invalid co-publication', async () => {
    const generatedAt = '2026-09-03T12:00:00.000Z';
    for (const id of ['rdap', 'whois']) {
      const current = JSON.parse(await loadCliLookupV1Fixture());
      current.version = SAVED_LOOKUP_SCHEMA_VERSION;
      current.generatedAt = generatedAt;
      const source = current[id].parsed;
      source[id === 'rdap' ? 'domain' : 'domainName'] = 'another.example';
      source.registrarIanaId = '2';
      current.registrarStanding = buildRegistrarStanding({ registrarIanaId: '2', now: new Date(generatedAt) });
      const retained = JSON.stringify(current);
      assert.equal((await verifyOfflineArtifact(retained)).state, 'structure_valid');
      assert.equal(parseSavedLookupDocument(retained).registrarStanding, undefined);
      const historical = JSON.parse(JSON.stringify(buildLookupEvidence(current, { generatedAt })));
      assert.equal(historical.analysis.registrarStanding, null);
      historical.analysis.registrarStanding = current.registrarStanding;
      const text = JSON.stringify(historical);
      assert.equal((await verifyOfflineArtifact(text)).state, 'structure_valid');
      const replay = await parseLookupEvidenceReplay(text);
      assert.equal(replay.facts.some(item => item.id === 'registration.registrar-accreditation'), false);
    }
    for (const registrarIanaId of ['123456789', 'invalid', '0']) {
      assert.equal(resolveRegistrarIanaId({ registrarIanaId: '2' }, { registrarIanaId }), null);
    }
  });

  test('historical first-match registrar standing remains verifiable but cannot decide a fresh assessment', async () => {
    const generatedAt = '2026-09-03T12:00:00.000Z';
    const current = JSON.parse(await loadCliLookupV1Fixture());
    current.version = SAVED_LOOKUP_SCHEMA_VERSION;
    current.generatedAt = generatedAt;
    current.rdap.fetchedAt = generatedAt;
    current.rdap.parsed.registrarIanaId = '2';
    current.registrarStanding = buildRegistrarStanding({ registrarIanaId: '2', now: new Date(generatedAt) });
    const historical = buildLookupEvidence(current, { generatedAt });
    const ids = ['2', '4'].map(identifier => ({ type: 'IANA Registrar ID', identifier }));
    current.rdap.parsed.registrar.publicIds = ids;
    const retained = JSON.stringify(current);
    assert.equal((await verifyOfflineArtifact(retained)).state, 'structure_valid');
    assert.equal(parseSavedLookupDocument(retained).registrarStanding, undefined);
    const exported = JSON.parse(JSON.stringify(historical));
    exported.sources.rdap.parsed.registrar.publicIds = ids;
    const text = JSON.stringify(exported);
    assert.equal((await verifyOfflineArtifact(text)).state, 'structure_valid');
    const replay = await parseLookupEvidenceReplay(text, { includeRecovery: true });
    assert.equal(replay.recoveryPublication?.registrarId, null);
    assert.equal(replay.facts.some(item => item.id === 'registration.registrar-accreditation'), false);
    // An older saved result could also retain both role entities but only
    // the first entity in its compatibility view. Re-export drops the roles.
    const registrar = ids.map(id => ({ publicIds: [id] }));
    current.rdap.parsed.registrar = registrar[0];
    current.rdap.parsed.entitiesByRole = { registrar };
    const reexport = buildLookupEvidence(parseSavedLookupDocument(JSON.stringify(current)), { generatedAt });
    assert.equal(reexport.analysis.registrarStanding, null);
    const restored = await parseLookupEvidenceReplay(JSON.stringify(reexport), { includeRecovery: true });
    assert.equal(restored.recoveryPublication?.registrarId, null);
  });

  test('binds retained service and registration identities without changing the historical apex fallback', async () => {
    const previous = parseSavedLookupDocument(await loadCliLookupV1Fixture());
    const apex = previous.registrableDomain;
    const child = `login.${apex}`;
    const previousAvailability = previous.availability as Record<string, unknown>;
    const availability = { ...previousAvailability, domain: apex, observationHostname: child };
    const classified = classifyQuery(child);
    const build = (evidence: Record<string, unknown>) => buildCliLookupDocument(
      child, classified, { ...previous, availability: evidence }, previous.generatedAt, 'deep',
    );
    const document = build(availability);
    const text = serializeCliLookupDocument(document);
    assert.equal((await verifyOfflineArtifact(text)).state, 'structure_valid');
    assert.equal(lookupObservationHostname(parseSavedLookupDocument(text).availability as typeof availability), child);
    for (const invalid of [
      { ...availability, observationHostname: `shop.${apex}` },
      { ...availability, observationHostname: 'outside.example' },
      { ...availability, domain: child },
    ]) {
      assert.throws(() => build(invalid), /observation scope|registrable domain/u);
      await assert.rejects(verifyOfflineArtifact(JSON.stringify({ ...document, availability: invalid })), /observation scope|registrable domain/u);
    }
    const historical = parseSavedLookupDocument(JSON.stringify({
      ...previous, query: child, inputHostname: child, isSubdomain: true,
      availability: { domain: apex, state: 'registered' },
    }));
    assert.equal(historical.version, PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION);
    assert.equal(lookupObservationHostname(historical.availability as typeof availability), apex);
  });

  test('accepts the frozen v1 document and a current document without rewriting either version', async () => {
    const legacyRaw = await loadCliLookupV1Fixture();
    const legacy = parseSavedLookupDocument(legacyRaw);
    assert.equal(legacy.version, PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION);

    const current = JSON.parse(legacyRaw) as Record<string, unknown>;
    current.version = SAVED_LOOKUP_SCHEMA_VERSION;
    current.generatedAt = '2026-09-03T12:00:00.000Z';
    current.availability = {
      ...(current.availability as Record<string, unknown>),
      pageIdentity: { status: 'success', publicationMetadata: pagePublicationMetadataFixture() },
      http: { status: 'success', response: { deliveryMetadata: httpDeliveryMetadataFixture() } },
    };
    (current.rdap as { parsed: Record<string, unknown> }).parsed.registrarIanaId = '900003';
    (current.whois as { parsed: Record<string, unknown> }).parsed.registrarIanaId = '0900003';
    current.registrarStanding = buildRegistrarStanding({
      registrarIanaId: '900003',
      now: new Date('2026-09-03T12:00:00.000Z'),
    });
    const parsed = parseSavedLookupDocument(JSON.stringify(current));
    assert.equal(parsed.version, SAVED_LOOKUP_SCHEMA_VERSION);
    assert.equal((parsed.registrarStanding as { ianaId: string }).ianaId, '900003');
    assert.deepEqual(SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS, [1, 2, 3]);

    current.generatedAt = '2026-09-03T08:00:00.000Z';
    const query = String(current.query);
    const fresh = buildCliLookupDocument(query, classifyQuery(query), current, String(current.generatedAt), 'deep');
    const restored = parseSavedLookupDocument(serializeCliLookupDocument(fresh));
    assert.equal(restored.registrarStanding, undefined);
    const reexport = buildLookupEvidence(restored, { generatedAt: '2026-09-03T14:00:00.000Z' });
    assert.equal(reexport.analysis.registrarStanding, null);
    assert.equal(reexport.diagnostics.clockIssues?.['registrar-standing']?.timeStatus, 'rejected');
    const replay = await parseLookupEvidenceReplay(JSON.stringify(reexport));
    assert.match(replay.limitations.join(' '), /Registrar standing: assessment withheld/u);
    assert.throws(
      () => parseSavedLookupDocument(JSON.stringify(current)),
      /observed after the saved Lookup time/iu,
    );
  });

  test('requires explicit zones for public and current documents', async () => {
    const base = JSON.parse(await loadCliLookupV1Fixture()) as Record<string, unknown>;
    assert.throws(
      () => parseSavedLookupDocument(JSON.stringify({
        ...base,
        generatedAt: '2026-01-15T12:00:00',
      })),
      /explicit timezone/u,
    );
    assert.throws(
      () => parseSavedLookupDocument(JSON.stringify({
        ...base,
        version: SAVED_LOOKUP_SCHEMA_VERSION,
        generatedAt: '2026-01-15T12:00:00',
      })),
      /explicit timezone/u,
    );
    assert.equal(parseSavedLookupDocument(JSON.stringify({
      ...base,
      version: SAVED_LOOKUP_SCHEMA_VERSION,
      generatedAt: '2026-01-15T12:00:00+11:00',
    })).generatedAt, '2026-01-15T01:00:00.000Z');
  });

  test('rejects future versions, malformed current metadata, and new fields in a legacy envelope', async () => {
    const base = JSON.parse(await loadCliLookupV1Fixture()) as Record<string, unknown>;
    for (const version of [0, 4, 99, '1', true, [1]]) {
      assert.throws(() => parseSavedLookupDocument(JSON.stringify({ ...base, version })), /version 1 or 2 or 3/iu);
    }
    const legacyWithCurrent = structuredClone(base);
    legacyWithCurrent.availability = {
      ...(legacyWithCurrent.availability as Record<string, unknown>),
      pageIdentity: { publicationMetadata: pagePublicationMetadataFixture() },
    };
    assert.throws(() => parseSavedLookupDocument(JSON.stringify(legacyWithCurrent)), /cannot contain version 2 evidence fields/iu);
    const malformed = structuredClone(legacyWithCurrent);
    malformed.version = 2;
    ((malformed.availability as Record<string, unknown>).pageIdentity as Record<string, unknown>).publicationMetadata = {
      ...pagePublicationMetadataFixture(), version: 2,
    };
    assert.throws(() => parseSavedLookupDocument(JSON.stringify(malformed)), /invalid homepage metadata/iu);

    const coercionBypass = structuredClone(base);
    coercionBypass.version = '1';
    coercionBypass.availability = {
      ...(coercionBypass.availability as Record<string, unknown>),
      pageIdentity: {
        status: 'success',
        publicationMetadata: { ...pagePublicationMetadataFixture(), version: 99 },
      },
    };
    assert.throws(() => parseSavedLookupDocument(JSON.stringify(coercionBypass)), /version 1 or 2/iu);

    const unavailableParent = structuredClone(base);
    unavailableParent.version = 2;
    unavailableParent.availability = {
      ...(unavailableParent.availability as Record<string, unknown>),
      pageIdentity: { status: 'error', publicationMetadata: pagePublicationMetadataFixture() },
      http: { status: 'error', response: { deliveryMetadata: httpDeliveryMetadataFixture() } },
    };
    assert.throws(() => parseSavedLookupDocument(JSON.stringify(unavailableParent)), /invalid homepage metadata/iu);

    const mismatchedStanding = structuredClone(base);
    mismatchedStanding.version = SAVED_LOOKUP_SCHEMA_VERSION;
    mismatchedStanding.generatedAt = '2026-09-03T12:00:00.000Z';
    (mismatchedStanding.rdap as { parsed: Record<string, unknown> }).parsed.registrarIanaId = '2';
    mismatchedStanding.registrarStanding = buildRegistrarStanding({
      registrarIanaId: '900003',
      now: new Date('2026-09-03T12:00:00.000Z'),
    });
    assert.throws(
      () => parseSavedLookupDocument(JSON.stringify(mismatchedStanding)),
      /does not match its retained registration sources/iu,
    );
  });
});
