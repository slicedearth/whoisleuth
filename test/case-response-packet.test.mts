import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildCaseResponsePacket,
  buildCaseResponsePreflight,
  buildCaseResponseReadiness,
  buildCaseResponseReviewDigest,
  buildResponsePacketProfilePreview,
  CASE_RESPONSE_PREFLIGHT_EVIDENCE_SCOPE,
  caseResponsePacketFilename,
  CASE_RESPONSE_PACKET_SCHEMA,
  CASE_RESPONSE_PACKET_VERSION,
  MAX_ABUSIVE_URLS,
  MAX_EXACT_URL_LENGTH,
  MAX_RESPONSE_CONTRADICTIONS,
  MAX_RESPONSE_ACTION_HISTORY,
  RESPONSE_AUTHORISATION_CONFIRMATION_IDS,
  RESPONSE_PACKET_PROFILES,
  RESPONSE_READINESS_ROW_IDS,
  verifyCaseResponsePacketIntegrity,
} from '../frontend/src/lib/analysis/case-response-packet.ts';
import { createCase, updateCase } from '../frontend/src/lib/analysis/case-model.ts';
import { validateOfflineArtifactStructure } from '../cli/offline-artifact-validation.mts';
import { buildCaseResponseReviewInputs } from '../packages/cases/case-response-packet.mts';
import { validateCaseResponseReviewInputs } from '../packages/cases/case-response-review-inputs.mts';
import { renderCaseResponsePacket } from '../packages/cases/case-response-packet-render.mts';
import { MAX_PACKET_SHARING_FILE_BYTES, readPacketFileSharingMetadata, reviewPacketSharingMetadata } from '../packages/cases/case-packet-sharing.mts';

const NOW = '2026-07-28T02:00:00.000Z';
const responseObject = { kind: 'domain' as const, identifier: 'report.example', incidentTargetId: null };

test('packet sharing review finds only included contradictions and marked claims linked to selected evidence', () => {
  let record = reviewedCase();
  const selected = record.evidencePins[0]!;
  const provenance = { origin: 'external_import', format: 'stix', sourceName: 'Selected source', publisher: null,
    sourceDigestSha256: 'a'.repeat(64), externalId: null, entityType: 'domain', entityValue: record.domain,
    observedAt: null, createdAt: null, modifiedAt: null, confidence: null, labels: [], markings: ['TLP:AMBER', 'Other restriction'] };
  for (const [kind, statement, evidencePinIds, markings] of [
    ['unknown', 'Not linked', [], ['TLP:RED']], ['unknown', 'Linked', [selected.id], provenance.markings],
    ['contradiction', 'Included by the writer', [], ['TLP:GREEN']],
  ] as const) {
    record = updateCase([record], record.id, { assertion: { kind, statement, evidencePinIds, provenance: { ...provenance, markings } } }, NOW).record;
  }
  const before = JSON.stringify(record);
  const material = buildCaseResponseReviewInputs(record, { ...packetInput(record), selectedEvidencePinIds: [selected.id] }, NOW);
  const result = reviewPacketSharingMetadata(record, material);
  assert.deepEqual(result.claims.map(item => [item.disclosed, item.pins.map(pin => pin.id), item.markings, item.otherMarkings]), [
    [false, [selected.id], ['TLP:AMBER'], true], [true, [], ['TLP:GREEN'], false],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /Not linked|TLP:RED|Selected source/u);
  assert.equal(reviewPacketSharingMetadata(record, buildCaseResponseReviewInputs(record, packetInput(record), NOW)).claims.length, 1);
  assert.equal(JSON.stringify(record), before);
  assert.equal(JSON.stringify(material).includes('TLP:AMBER'), false);
});

test('selected original checks return metadata only and reject duplicate keys or excess bytes', async () => {
  const result = await readPacketFileSharingMetadata(new Blob(['{"markings":["TLP:RED"],"email":"not returned","text":"TLP:GREEN"}']));
  assert.deepEqual(result, { markings: ['TLP:RED'], riskyKeyCount: 1 });
  const event = { Event: { Tag: [{ name: 'tlp:red' }], Attribute: [{ Tag: [{ name: 'tlp:amber' }] }] } };
  const raw = (value: unknown) => readPacketFileSharingMetadata(new Blob([JSON.stringify(value)]));
  assert.deepEqual((await raw(event)).markings, ['TLP:AMBER', 'TLP:RED']);
  const nested = { Event: { Tag: [{ name: 'tlp:green' }], Object: [{ Attribute: [{ Tag: event.Event.Tag }] }] } };
  assert.deepEqual((await raw(nested)).markings, ['TLP:GREEN', 'TLP:RED']);
  assert.deepEqual((await raw({ Tag: event.Event.Tag, labels: ['tlp:red'], text: 'tlp:amber' })).markings, []);
  await assert.rejects(readPacketFileSharingMetadata(new Blob(['{"tlp":"red","tlp":"clear"}'])));
  await assert.rejects(readPacketFileSharingMetadata(new Blob([new Uint8Array(MAX_PACKET_SHARING_FILE_BYTES + 1)])), RangeError);
});

function reviewedCase() {
  const created = createCase({
    domain: 'report.example',
    status: 'escalated',
    disposition: 'confirmed_abuse',
    reviewReasonCode: 'confirmed_credential_abuse',
    evidence: {
      inputHostname: 'login.report.example',
      scanDepth: 'deep',
      availability: 'registered',
      capturedAt: NOW,
    },
  }, NOW);
  const pinned = updateCase([created], created.id, {
    evidencePin: { label: 'Observed path', value: 'A credential form was observed.', observedAt: NOW },
  }, NOW).record;
  const reasoned = updateCase([pinned], pinned.id, {
    decision: {
      summary: 'Escalate',
      rationale: 'The selected evidence requires external review.',
      evidencePinIds: [pinned.evidencePins[0]!.id],
    },
  }, NOW).record;
  let record = updateCase([reasoned], reasoned.id, {
    action: {
      type: 'registrar_report',
      responseObjects: [responseObject],
      recipient: 'Registrar abuse desk',
      contactSource: 'RDAP entity role',
      routeObservedAt: NOW,
    },
  }, NOW).record;
  const actionId = record.actions[0]!.id;
  const states = ['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const;
  for (const [index, nextState] of states.entries()) {
    const at = new Date(Date.parse(NOW) + (index + 1) * 60_000).toISOString();
    record = updateCase([record], record.id, {
      actionUpdate: {
        id: actionId,
        transition: { nextState, sourceClass: 'analyst', provenance: `analyst_${nextState}` },
      },
    }, at).record;
  }
  record = updateCase([record], record.id, {
    actionUpdate: {
      id: actionId,
      transition: {
        nextState: 'acknowledged',
        sourceClass: 'provider',
        provenance: 'provider_acknowledgement',
        reference: 'CASE-123',
        providerOutcome: 'accepted_for_review',
        outcomeDetail: 'Acknowledged for provider review.',
      },
    },
  }, '2026-07-28T02:10:00.000Z').record;
  return updateCase([record], record.id, {
    observedEffectReview: {
      state: 'still_observed',
      responseObject,
      observedAt: '2026-07-28T02:20:00.000Z',
      sourceClass: 'analyst',
      source: 'Independent fixture review',
      completeness: 'partial',
      limitations: ['Only the retained path was reviewed.'],
    },
  }, '2026-07-28T02:20:00.000Z').record;
}

function packetInput(caseRecord: ReturnType<typeof reviewedCase>) {
  return {
    profile: 'registrar',
    category: 'Credential phishing',
    affectedParty: 'Example service',
    abusiveUrls: ['https://report.example/sign-in?campaign=one'],
    observedHarm: 'The page requested account credentials.',
    observedAt: NOW,
    actionId: caseRecord.actions[0]!.id,
    selectedEvidencePinIds: [] as string[],
    readiness: {
      infrastructureResponsibility: {
        state: 'complete',
        detail: 'The selected registration evidence identifies the registrar role at observation time.',
        limitations: ['Registrar responsibility is limited to the documented policy route.'],
      },
      authorityReview: {
        state: 'complete',
        detail: 'The analyst confirmed authority for this exact recipient and scope.',
        limitations: [],
      },
      contradictionsReview: {
        state: 'complete',
        detail: 'The analyst reviewed the exact packet inputs for contradictory evidence.',
        limitations: ['This review is limited to the selected browser-local evidence.'],
      },
      sourceLimitations: {
        state: 'partial',
        detail: 'Known source limitations are explicitly retained.',
        limitations: ['The contact route was not tested.'],
      },
    },
    artefactReferences: [{
      id: 'capture-one',
      label: 'Reviewed capture metadata',
      mediaType: 'image/png',
      capturedAt: NOW,
      source: 'analyst capture',
      digestSha256: 'a'.repeat(64),
      byteLength: 1024,
      limitations: ['The raw capture is not embedded in this packet.'],
      rawPayload: 'must not be retained',
    }],
  };
}

describe('case response packet', () => {
  test('keeps Markdown prose and URLs inert while preserving exact JSON and email evidence', async () => {
    const record = reviewedCase();
    for (const harm of ['# Injected heading', '- Injected bullet', '1. Injected list', '---', '[Link](https://other.example/)']) {
      const input = { ...packetInput(record), observedHarm: harm };
      const result = await buildCaseResponsePacket(record, input, NOW);
      assert.equal(result.json.incident.observedHarm, harm);
      assert.ok(result.email.includes(harm));
      assert.equal(result.markdown.split('\n').includes(harm), false);
      assert.ok(result.email.includes(input.abusiveUrls[0]!));
      assert.equal(result.json.incident.abusiveUrls[0], input.abusiveUrls[0]);
      assert.ok(result.markdown.includes('https\\://report.example/sign-in?campaign=one'));
      assert.ok(await verifyCaseResponsePacketIntegrity(result.json));
    }
  });

  test('recipient email omits absent lifecycle placeholders and preserves independently available outcomes', async () => {
    const record = reviewedCase();
    const { json } = await buildCaseResponsePacket(record, packetInput(record), NOW);
    assert.ok(json.responseLifecycle.latestProviderOutcome);
    for (const provider of [false, true]) for (const change of [false, true]) {
      const packet: Parameters<typeof renderCaseResponsePacket>[0] = { ...json, responseLifecycle: { ...json.responseLifecycle,
        latestProviderOutcome: provider ? json.responseLifecycle.latestProviderOutcome : null,
        latestObservedChangeAt: change ? NOW : null,
      } };
      const before: string = JSON.stringify(packet);
      const rendered = renderCaseResponsePacket(packet);
      assert.equal(rendered.email.includes('Provider outcome time:'), provider);
      assert.equal(rendered.email.includes('Independently observed change time:'), change);
      assert.doesNotMatch(rendered.email, /Withheld because|typed event state|independent change state/u);
      assert.match(rendered.markdown, /Provider outcome time:/u);
      assert.match(rendered.markdown, /Independently observed change time:/u);
      assert.equal(JSON.stringify(packet), before);
    }
  });

  test('recipient review fields match the writer without disclosing private originals or unselected evidence', async () => {
    const record = reviewedCase();
    record.evidencePins[0]!.value = 'private-pin-value-sentinel';
    const changed = updateCase([record], record.id, { note: 'private-case-note-sentinel', evidencePin: {
      label: 'unselected-pin-sentinel', value: 'private-second-pin-sentinel', source: 'Private source', observedAt: NOW,
    } }, NOW).record;
    const input = { ...packetInput(changed), selectedEvidencePinIds: [record.evidencePins[0]!.id],
      abusiveUrls: ['https://report.example/exact?review=selected-fragment#chosen'] };
    const before = structuredClone(changed);
    const material = buildCaseResponseReviewInputs(changed, input, NOW);
    const packet = (await buildCaseResponsePacket(changed, input, NOW)).json;
    for (const key of ['incident', 'recipientRoute', 'contacts', 'selectedEvidence', 'contradictions', 'artefactReferences', 'escalationHistory', 'responseLifecycle'] as const) {
      assert.deepEqual(material[key], packet[key]);
    }
    assert.deepEqual(material.incident.abusiveUrls, ['https://report.example/exact?review=selected-fragment#chosen']);
    assert.deepEqual(material.selectedEvidence.map(pin => pin.id), [record.evidencePins[0]!.id]);
    assert.doesNotMatch(JSON.stringify(material), /private-pin-value-sentinel|private-case-note-sentinel|unselected-pin-sentinel|private-second-pin-sentinel/u);
    assert.doesNotMatch(JSON.stringify(packet), /private-pin-value-sentinel|private-case-note-sentinel|unselected-pin-sentinel|private-second-pin-sentinel/u);
    assert.deepEqual(changed, before);
  });

  test('selected observation hostnames survive offline packet verification and bind the reviewed digest', async () => {
    const caseRecord = reviewedCase();
    const input = packetInput(caseRecord);
    input.selectedEvidencePinIds = [caseRecord.evidencePins[0]!.id];
    caseRecord.evidencePins[0]!.observationHostname = 'portal.report.example';
    const digest = await buildCaseResponseReviewDigest(caseRecord, input, NOW);
    const packet = await buildCaseResponsePacket(caseRecord, input, NOW);
    assert.equal(packet.json.selectedEvidence[0]?.observationHostname, 'portal.report.example');
    assert.match(packet.markdown, /portal\.report\.example/u);
    assert.match(packet.email, /portal\.report\.example/u);
    assert.equal(await verifyCaseResponsePacketIntegrity(packet.json), true);
    assert.doesNotThrow(() => validateOfflineArtifactStructure(CASE_RESPONSE_PACKET_SCHEMA, packet.json));
    const review = buildCaseResponseReviewInputs(caseRecord, input, NOW);
    assert.doesNotThrow(() => validateCaseResponseReviewInputs(review));
    let accessorReads = 0;
    Object.defineProperty(review.selectedEvidence[0]!, 'observationHostname', { get() { accessorReads += 1; return 'portal.report.example'; } });
    assert.throws(() => validateCaseResponseReviewInputs(review), /accessors/u);
    assert.equal(accessorReads, 0);
    caseRecord.evidencePins[0]!.observationHostname = 'another.report.example';
    assert.notEqual(await buildCaseResponseReviewDigest(caseRecord, input, NOW), digest);
    packet.json.selectedEvidence[0]!.observationHostname = 'another.report.example';
    assert.equal(await verifyCaseResponsePacketIntegrity(packet.json), false);
  });

  test('refuses malformed packet shells before current v9 output', async () => {
    for (const version of [5, 6, 7, 8] as const) {
      assert.equal(await verifyCaseResponsePacketIntegrity({
        schema: CASE_RESPONSE_PACKET_SCHEMA,
        schemaVersion: version,
      } as Parameters<typeof verifyCaseResponsePacketIntegrity>[0]), false);
    }
  });

  test('withholds a latest independent verdict when the retained latest-time reviews disagree', async () => {
    const caseRecord = reviewedCase();
    const original = caseRecord.observedEffects.reviews[0];
    assert.ok(original);
    caseRecord.observedEffects = { ...caseRecord.observedEffects, reviews: [
      { ...original, id: 'first-review', state: 'still_observed' },
      { ...original, id: 'second-review', state: 'not_reproduced' },
    ] };
    const result = await buildCaseResponsePacket(caseRecord, packetInput(caseRecord), NOW);
    assert.equal(result.json.responseLifecycle.latestObservedEffect, null);
    assert.match(result.json.responseLifecycle.limitations.join(' '), /single latest independent review cannot be selected/u);
    assert.doesNotMatch(result.markdown, /Latest independent review: (?:still observed|not reproduced)/u);
    assert.equal(caseRecord.observedEffects.reviews.length, 2);
    assert.equal(await verifyCaseResponsePacketIntegrity(result.json), true);
  });

  test('builds reviewable JSON, Markdown, and email without a submission action', async () => {
    const caseRecord = reviewedCase();
    caseRecord.evidencePins[0]!.importContentSha256 = 'd'.repeat(64);
    const input = packetInput(caseRecord);
    input.selectedEvidencePinIds = [caseRecord.evidencePins[0]!.id];
    const result = await buildCaseResponsePacket(caseRecord, input, NOW);
    assert.equal(result.json.schema, CASE_RESPONSE_PACKET_SCHEMA);
    assert.equal(result.json.schemaVersion, CASE_RESPONSE_PACKET_VERSION);
    assert.equal(result.json.reviewRequired, true);
    assert.equal(result.json.submissionPerformed, false);
    assert.equal(result.json.selectedEvidence.length, 1);
    assert.equal(Object.hasOwn(result.json.selectedEvidence[0]!, 'importContentSha256'), false);
    assert.equal(JSON.stringify(result.json).includes('d'.repeat(64)), false);
    assert.equal(result.json.authorisation.status, 'draft');
    assert.equal(result.json.profile.id, 'registrar');
    assert.match(result.json.profile.subject, /Reviewed domain abuse report/u);
    assert.equal(result.json.contacts.length, 1);
    assert.equal(result.json.recipientRoute?.actionId, caseRecord.actions[0]!.id);
    assert.equal(result.json.recipientRoute?.source, 'RDAP entity role');
    assert.equal(result.json.recipientRoute?.observedAt, NOW);
    assert.deepEqual(result.json.actionBinding.lineageActionIds, [caseRecord.actions[0]!.id]);
    assert.equal(result.json.provenance.evidencePinCount, 1);
    assert.equal(result.json.provenance.decisionCount, 1);
    assert.equal(result.json.provenance.observationAge.band, 'under_24_hours');
    assert.equal(result.json.escalationHistory.length, 1);
    assert.equal(result.json.escalationHistory[0]?.reference, 'CASE-123');
    assert.equal(result.json.escalationHistory[0]?.transitions.length, 6);
    assert.equal(result.json.responseLifecycle.providerOutcomeState, 'available');
    assert.equal(result.json.responseLifecycle.latestProviderOutcome?.occurredAt, '2026-07-28T02:10:00.000Z');
    assert.equal(result.json.responseLifecycle.observedChangeState, 'missing');
    assert.equal(result.json.responseLifecycle.latestObservedEffect?.observedAt, '2026-07-28T02:20:00.000Z');
    assert.equal(result.json.responseLifecycle.latestObservedChangeAt, null);
    assert.equal(result.json.artefactReferences.length, 1);
    assert.equal(JSON.stringify(result.json).includes('must not be retained'), false);
    assert.equal(JSON.stringify(result.json).includes('login.report.example'), false);
    assert.equal(result.markdown.includes('login.report.example'), false);
    assert.equal(result.email.includes('login.report.example'), false);
    assert.deepEqual(result.json.readiness.rows.map((row) => row.id), RESPONSE_READINESS_ROW_IDS);
    assert.equal(result.json.preflight.canExport, true);
    assert.equal(result.json.preflight.status, 'ready_for_review');
    assert.equal(result.json.preflight.actionSummary.acknowledged, 1);
    assert.match(result.json.integrity.digestSha256, /^[a-f0-9]{64}$/u);
    assert.equal(await verifyCaseResponsePacketIntegrity(result.json), true);
    assert.match(result.markdown, /Selected response route/u);
    assert.match(result.markdown, /RDAP entity role/u);
    assert.match(result.markdown, /Canonical packet SHA-256/u);
    assert.match(result.email, /was not submitted automatically/u);
    assert.match(result.email, /Selected evidence:/u);
    assert.match(result.email, /Reviewed packet SHA-256:/u);
    assert.match(result.email, /Attach the reviewed packet/u);
    assert.doesNotMatch(result.email, /mailto:/u);
  });

  test('binds every explicit authorisation confirmation to exact canonical reviewed inputs', async () => {
    const caseRecord = reviewedCase();
    const input = packetInput(caseRecord);
    input.selectedEvidencePinIds = [caseRecord.evidencePins[0]!.id];
    const reviewedInputDigestSha256 = await buildCaseResponseReviewDigest(caseRecord, input, NOW);
    const confirmed = {
      ...input,
      authorisation: {
        reviewedInputDigestSha256,
        confirmedAt: NOW,
        confirmations: Object.fromEntries(RESPONSE_AUTHORISATION_CONFIRMATION_IDS.map((id) => [id, true])),
      },
    };
    const authorised = await buildCaseResponsePacket(caseRecord, confirmed, NOW);
    assert.equal(authorised.json.authorisation.status, 'authorised');
    assert.equal(authorised.json.authorisation.digestMatches, true);
    assert.deepEqual(authorised.json.authorisation.missingConfirmations, []);
    assert.match(authorised.email, /bound to explicit review confirmations/iu);

    const materiallyChanged = await buildCaseResponsePacket(caseRecord, {
      ...confirmed,
      observedHarm: 'The page requested credentials and a one-time code.',
    }, NOW);
    assert.equal(materiallyChanged.json.authorisation.status, 'draft');
    assert.equal(materiallyChanged.json.authorisation.digestMatches, false);
    assert.match(materiallyChanged.json.authorisation.limitations.join(' '), /material inputs changed.*stale/iu);

    const missingOne = await buildCaseResponsePacket(caseRecord, {
      ...input,
      authorisation: {
        reviewedInputDigestSha256,
        confirmedAt: NOW,
        confirmations: Object.fromEntries(RESPONSE_AUTHORISATION_CONFIRMATION_IDS.map((id) => [id, id !== 'privacyRedactions'])),
      },
    }, NOW);
    assert.equal(missingOne.json.authorisation.status, 'draft');
    assert.deepEqual(missingOne.json.authorisation.missingConfirmations, ['privacyRedactions']);

    const withoutContradictionReview = {
      ...input,
      readiness: {
        infrastructureResponsibility: input.readiness.infrastructureResponsibility,
        authorityReview: input.readiness.authorityReview,
        sourceLimitations: input.readiness.sourceLimitations,
      },
    };
    const noContradictionDigest = await buildCaseResponseReviewDigest(caseRecord, withoutContradictionReview, NOW);
    const unreviewedContradictions = await buildCaseResponsePacket(caseRecord, {
      ...withoutContradictionReview,
      authorisation: {
        reviewedInputDigestSha256: noContradictionDigest,
        confirmedAt: NOW,
        confirmations: Object.fromEntries(RESPONSE_AUTHORISATION_CONFIRMATION_IDS.map((id) => [id, true])),
      },
    }, NOW);
    assert.equal(unreviewedContradictions.json.readiness.rows.find((row) => row.id === 'contradictions')?.state, 'not_provided');
    assert.equal(unreviewedContradictions.json.authorisation.status, 'draft');

    const futureConfirmation = await buildCaseResponsePacket(caseRecord, {
      ...confirmed,
      authorisation: {
        ...confirmed.authorisation,
        confirmedAt: '2026-07-28T02:06:00.001Z',
      },
    }, NOW);
    assert.equal(futureConfirmation.json.authorisation.status, 'draft');
    assert.equal(futureConfirmation.json.authorisation.confirmedAt, null);
    assert.match(futureConfirmation.json.authorisation.limitations.join(' '), /No valid confirmation time/iu);
  });

  test('uses only the five explicit readiness states for every profile-specific row', () => {
    const caseRecord = reviewedCase();
    const input = packetInput(caseRecord);
    input.selectedEvidencePinIds = [caseRecord.evidencePins[0]!.id];
    const readiness = buildCaseResponseReadiness(caseRecord, input, NOW);
    assert.deepEqual(readiness.rows.map((row) => row.id), RESPONSE_READINESS_ROW_IDS);
    assert.equal(readiness.rows.length, 10);
    assert.equal(readiness.rows.every((row) => ['complete', 'partial', 'stale', 'unavailable', 'not_provided'].includes(row.state)), true);
    assert.equal(readiness.rows.find((row) => row.id === 'recipient_route')?.state, 'complete');
    assert.equal(readiness.rows.find((row) => row.id === 'authority_review')?.state, 'complete');
    assert.equal(readiness.rows.find((row) => row.id === 'contradictions')?.state, 'complete');
    assert.equal(readiness.rows.find((row) => row.id === 'source_limitations')?.state, 'partial');
  });

  test('bounds selected action lineage and withholds provider timing when the lineage is incomplete', async () => {
    let caseRecord = reviewedCase();
    let originActionId = caseRecord.actions[0]!.id;
    for (let index = caseRecord.actions.length; index <= MAX_RESPONSE_ACTION_HISTORY; index += 1) {
      caseRecord = updateCase([caseRecord], caseRecord.id, {
        action: {
          type: 'registrar_report',
          recipient: `Bounded registrar route ${index}`,
          contactSource: 'Fixture route',
          routeObservedAt: NOW,
          originActionId,
        },
      }, new Date(Date.parse(NOW) + index * 60_000).toISOString()).record;
      originActionId = caseRecord.actions.at(-1)!.id;
    }
    const input = packetInput(caseRecord);
    input.actionId = caseRecord.actions.at(-1)!.id;
    input.selectedEvidencePinIds = [caseRecord.evidencePins[0]!.id];
    const result = await buildCaseResponsePacket(caseRecord, input, new Date(Date.parse(NOW) + 3_600_000).toISOString());
    assert.equal(result.json.escalationHistory.length, MAX_RESPONSE_ACTION_HISTORY);
    assert.equal(result.json.escalationHistoryOmitted, 1);
    assert.match(result.json.escalationHistoryLimitations.join(' '), /origin lineage.*cycle/iu);
    assert.equal(result.json.responseLifecycle.providerOutcomeState, 'ambiguous');
    assert.equal(result.json.responseLifecycle.latestProviderOutcome, null);
    assert.match(result.markdown, /Unrelated Case actions excluded from packet: 1/iu);
  });

  test('a contradiction beyond the packet window remains open in preflight, review and export', async () => {
    const base = reviewedCase();
    const claims = Array.from({ length: MAX_RESPONSE_CONTRADICTIONS + 1 }, (_, index) => ({
      id: `claim-${index}`, kind: 'contradiction' as const, statement: `Retained claim ${index}`,
      state: index === 0 ? 'open' as const : 'resolved' as const,
      rationale: null, evidencePinIds: [], evidenceRelations: [], createdAt: NOW, updatedAt: NOW,
    }));
    for (const assertions of [claims, [...claims].reverse(), claims.map(claim => ({ ...claim, state: 'open' as const }))]) {
      const record = { ...base, assertions };
      const input = packetInput(record);
      const preflight = buildCaseResponsePreflight(record, input, NOW);
      assert.equal(preflight.checks.find(check => check.id === 'contradictory_evidence')?.state, 'caution');
      const review = buildCaseResponseReviewInputs(record, input, NOW);
      const packet = await buildCaseResponsePacket(record, input, NOW);
      assert.equal(review.contradictions.length, MAX_RESPONSE_CONTRADICTIONS);
      assert.ok(review.contradictions.some(claim => claim.state === 'open'));
      assert.deepEqual(packet.json.contradictions, review.contradictions);
      for (const readiness of [buildCaseResponseReadiness(record, input, NOW), review.readiness, packet.json.readiness]) {
        const row = readiness.rows.find(row => row.id === 'contradictions');
        assert.equal(row?.state, 'partial');
        assert.match(row?.detail ?? '', /1 omitted/u);
      }
      assert.ok(await verifyCaseResponsePacketIntegrity(packet.json));
    }
  });

  test('requires all incident facts and at least one exact safe URL', async () => {
    const base = {
      category: 'Phishing',
      affectedParty: 'Example service',
      observedHarm: 'A credential request was observed.',
      observedAt: NOW,
    };
    await assert.rejects(buildCaseResponsePacket(reviewedCase(), { ...base, abusiveUrls: [] }, NOW), /required/u);
    await assert.rejects(buildCaseResponsePacket(reviewedCase(), { ...base, abusiveUrls: ['javascript:alert(1)'] }, NOW), /required/u);
    await assert.rejects(buildCaseResponsePacket(reviewedCase(), { ...base, abusiveUrls: ['https://user:secret@report.example/'] }, NOW), /required/u);
    const overlong = `https://report.example/${'a'.repeat(MAX_EXACT_URL_LENGTH)}`;
    await assert.rejects(buildCaseResponsePacket(reviewedCase(), { ...base, abusiveUrls: [overlong] }, NOW), new RegExp(`limited to ${MAX_EXACT_URL_LENGTH} characters`, 'u'));
  });

  test('bounds URLs and excludes contact candidates not owned by the selected Case action', async () => {
    const caseRecord = reviewedCase();
    const urls = Array.from({ length: MAX_ABUSIVE_URLS + 5 }, (_, index) => `https://report.example/path-${index}`);
    for (const abusiveUrls of [urls, urls.join('\n'), Array(MAX_ABUSIVE_URLS * 2 + 1).fill(urls[0])]) {
      const input = { ...packetInput(caseRecord), abusiveUrls };
      const preflight = buildCaseResponsePreflight(caseRecord, input, NOW);
      assert.equal(preflight.canExport, false);
      assert.match(preflight.checks.find(check => check.id === 'required_incident_fields')?.detail ?? '', /at most 20 distinct/u);
      assert.equal(buildCaseResponseReadiness(caseRecord, input, NOW).rows.find(row => row.id === 'exact_url')?.state, 'partial');
      assert.throws(() => buildCaseResponseReviewInputs(caseRecord, input, NOW), /at most 20 distinct/u);
      await assert.rejects(buildCaseResponsePacket(caseRecord, input, NOW), /at most 20 distinct/u);
    }
    urls.splice(MAX_ABUSIVE_URLS);
    urls.push(urls[0]!);
    const result = await buildCaseResponsePacket(caseRecord, {
      category: 'Phishing',
      affectedParty: 'Example service',
      abusiveUrls: urls,
      observedHarm: 'A credential request was observed.',
      observedAt: NOW,
      actionId: caseRecord.actions[0]!.id,
      contacts: [
        { kind: 'registry', contact: 'https://registry.example/report' },
        { kind: 'registry', contact: 'https://registry.example/report' },
        { kind: 'unknown', contact: 'ignored' },
      ],
    }, NOW);
    assert.equal(result.json.incident.abusiveUrls.length, MAX_ABUSIVE_URLS);
    assert.equal(result.json.contacts.length, 1);
    assert.equal(result.json.contacts[0]?.contact, 'Registrar abuse desk');
    assert.equal(JSON.stringify(result.json).includes('registry.example'), false);
  });

  test('removes every control character from packet fields and rendered drafts', async () => {
    let caseRecord = reviewedCase();
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      action: {
        type: 'security_contact_report',
        recipient: 'security@example.test\r\n\u0007',
        contactSource: 'security.txt\tpublication\u007f',
        routeObservedAt: NOW,
        contactLimitations: ['Monitoring\rstatus\nis\u0007unknown.'],
      },
    }, NOW).record;
    const actionId = caseRecord.actions.at(-1)!.id;
    const result = await buildCaseResponsePacket(caseRecord, {
      profile: 'security_contact',
      category: 'Credential\rphishing\nreview\u0007',
      affectedParty: 'Example\tservice\u007fteam',
      abusiveUrls: ['https://report.example/sign-in'],
      observedHarm: 'A credential\rform\nwas\u0007observed.',
      observedAt: NOW,
      actionId,
      contacts: [{
        kind: 'registrar',
        contact: 'abuse@example.test\r\n\u0007',
        source: 'registrar\tRDAP\u007f',
        limitations: ['Monitoring\rstatus\nis\u0007unknown.'],
      }],
    }, NOW);
    const control = /[\u0000-\u001f\u007f]/u;
    const renderedControl = /[\u0000-\u0009\u000b-\u001f\u007f]/u;
    const contact = result.json.contacts[0];

    for (const value of [
      result.json.incident.category,
      result.json.incident.affectedParty,
      result.json.incident.observedHarm,
      contact?.contact ?? '',
      contact?.source ?? '',
      ...(contact?.limitations ?? []),
    ]) {
      assert.doesNotMatch(value, control);
    }
    assert.doesNotMatch(result.markdown, renderedControl);
    assert.doesNotMatch(result.email, renderedControl);
    assert.match(result.email, /^Subject: Reviewed security finding: report\.example \(Credential phishing review\)$/mu);
  });

  test('marks old evidence for refresh and detects packet changes', async () => {
    const caseRecord = reviewedCase();
    const result = await buildCaseResponsePacket(caseRecord, {
      category: 'Phishing',
      affectedParty: 'Example service',
      abusiveUrls: ['https://report.example/sign-in'],
      observedHarm: 'A credential request was observed.',
      observedAt: '2026-07-01T00:00:00.000Z',
      actionId: caseRecord.actions[0]!.id,
    }, NOW);
    assert.equal(result.json.provenance.observationAge.band, 'over_seven_days');
    assert.equal(result.json.provenance.observationAge.refreshRecommended, true);
    assert.equal(result.json.preflight.status, 'review_cautions');
    assert.equal(
      result.json.preflight.checks.find((item) => item.id === 'evidence_freshness')?.state,
      'caution',
    );
    assert.match(result.markdown, /Refresh evidence before submission/u);

    result.json.incident.observedHarm = 'Changed after export';
    assert.equal(await verifyCaseResponsePacketIntegrity(result.json), false);
  });

  test('retains undated selected evidence and its incomplete provenance under explicit analyst review', async () => {
    const caseRecord = reviewedCase();
    caseRecord.evidencePins[0]!.observedAt = null;
    const input = { ...packetInput(caseRecord), selectedEvidencePinIds: [caseRecord.evidencePins[0]!.id] };
    const result = await buildCaseResponsePacket(caseRecord, {
      ...input,
      authorisation: {
        reviewedInputDigestSha256: await buildCaseResponseReviewDigest(caseRecord, input, NOW),
        confirmedAt: NOW,
        confirmations: Object.fromEntries(RESPONSE_AUTHORISATION_CONFIRMATION_IDS.map((id) => [id, true])),
      },
    }, NOW);
    assert.equal(result.json.selectedEvidence.length, 1);
    assert.equal(result.json.selectedEvidence[0]!.observedAt, null);
    assert.equal(result.json.incident.observedAt, NOW);
    assert.equal(result.json.readiness.rows.find((row) => row.id === 'capture_provenance')?.state, 'partial');
    assert.equal(result.json.authorisation.status, 'authorised');
    assert.equal((await buildCaseResponsePacket(caseRecord, input, NOW)).json.authorisation.status, 'draft');
    assert.match(result.markdown, /Observation time unavailable/iu);
    assert.equal(await verifyCaseResponsePacketIntegrity(result.json), true);
    validateOfflineArtifactStructure(CASE_RESPONSE_PACKET_SCHEMA, result.json);
  });

  test('requires the incident time even when an unrelated dated snapshot and pin are retained', async () => {
    const caseRecord = reviewedCase();
    for (const observedAt of [null, '', '2026-07-28T02:00:00']) {
      const input = { ...packetInput(caseRecord), observedAt };
      const readiness = buildCaseResponseReadiness(caseRecord, input, NOW);
      assert.equal(readiness.rows.find((row) => row.id === 'observation_time')?.state, 'not_provided');
      assert.equal(buildCaseResponsePreflight(caseRecord, input, NOW).canExport, false);
      await assert.rejects(buildCaseResponsePacket(caseRecord, input, NOW), /observation time.*required/iu);
    }
  });

  test('preflight blocks missing incident facts and keeps review gaps explicit', () => {
    const preflight = buildCaseResponsePreflight(reviewedCase(), {
      profile: 'registrar',
      category: '',
      affectedParty: '',
      abusiveUrls: [],
      observedHarm: '',
      observedAt: null,
      contacts: [],
    }, NOW);
    assert.equal(preflight.canExport, false);
    assert.equal(preflight.status, 'needs_input');
    assert.equal(preflight.counts.block, 5);
    assert.equal(preflight.checks.find((item) => item.id === 'recipient_route')?.state, 'block');
    assert.equal(preflight.checks.find((item) => item.id === 'packet_action')?.state, 'block');
  });

  test('does not describe unlinked decisions or drafting actions as reviewed response evidence', () => {
    let caseRecord = createCase({
      domain: 'review-state.example',
      disposition: 'suspicious',
      reviewReasonCode: 'other_reviewed',
    }, NOW);
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      evidencePin: { label: 'Retained observation', value: 'A bounded observation.', observedAt: NOW },
    }, NOW).record;
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      decision: { summary: 'Review externally', rationale: 'A rationale without an evidence link.' },
    }, NOW).record;
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      action: {
        type: 'registrar_report',
        recipient: 'Reviewed route',
        contactSource: 'Published policy',
        routeObservedAt: NOW,
      },
    }, NOW).record;
    const actionId = caseRecord.actions[0]!.id;
    const input = {
      ...packetInput(caseRecord),
      actionId,
      selectedEvidencePinIds: [caseRecord.evidencePins[0]!.id],
    };
    let preflight = buildCaseResponsePreflight(caseRecord, input, NOW);
    assert.equal(preflight.checks.find((item) => item.id === 'analyst_decision')?.state, 'caution');
    assert.equal(preflight.checks.find((item) => item.id === 'case_disposition')?.state, 'caution');
    assert.equal(preflight.checks.find((item) => item.id === 'action_tracking')?.state, 'caution');
    assert.match(preflight.checks.find((item) => item.id === 'action_tracking')?.detail ?? '', /before reviewed state/u);

    caseRecord = updateCase([caseRecord], caseRecord.id, {
      decision: {
        summary: 'Evidence-linked review',
        rationale: 'The retained observation is the basis for this decision.',
        evidencePinIds: [caseRecord.evidencePins[0]!.id],
      },
    }, NOW).record;
    for (const [index, nextState] of (['ready_for_review', 'reviewed'] as const).entries()) {
      const occurredAt = new Date(Date.parse(NOW) + (index + 1) * 60_000).toISOString();
      caseRecord = updateCase([caseRecord], caseRecord.id, {
        actionUpdate: {
          id: actionId,
          transition: { nextState, occurredAt, sourceClass: 'analyst', provenance: `analyst_${nextState}` },
        },
      }, occurredAt).record;
    }
    preflight = buildCaseResponsePreflight(caseRecord, { ...input, actionId }, NOW);
    assert.equal(preflight.checks.find((item) => item.id === 'analyst_decision')?.state, 'pass');
    assert.equal(preflight.checks.find((item) => item.id === 'case_disposition')?.state, 'pass');
    assert.equal(preflight.checks.find((item) => item.id === 'action_tracking')?.state, 'pass');
  });

  test('keeps case-response preflight case-owned when transient Lookup facts are unavailable', () => {
    assert.deepEqual(CASE_RESPONSE_PREFLIGHT_EVIDENCE_SCOPE, {
      version: 1,
      owner: 'case',
      inputs: [
        'incident_fields', 'evidence_pins', 'analyst_decisions', 'analyst_assertions',
        'recipient_routes', 'case_disposition', 'case_actions',
      ],
      lookupDecisionFacts: 'unavailable',
      limitation: 'Lookup Decision Facts are transient and are not copied into saved Cases. Case-response preflight evaluates only explicit case-owned records and analyst-entered incident context; it does not reconstruct Decision Facts from weaker saved fields.',
    });
    const input = {
      category: '', affectedParty: '', abusiveUrls: [], observedHarm: '', observedAt: null, contacts: [],
    };
    const caseRecord = reviewedCase();
    const baseline = buildCaseResponsePreflight(caseRecord, input, NOW);
    const withUnavailableFacts = buildCaseResponsePreflight(
      caseRecord,
      { ...input, decisionFacts: [{ id: 'must-not-be-consumed' }] } as typeof input,
      NOW,
    );
    assert.deepEqual(withUnavailableFacts, baseline);
    assert.equal(JSON.stringify(withUnavailableFacts).includes('must-not-be-consumed'), false);
  });

  test('uses bounded path-safe filenames', () => {
    const filename = caseResponsePacketFilename('../REPORT.example', 'json', NOW);
    assert.equal(filename, 'whoisleuth-response-..-report.example-2026-07-28.json');
    assert.doesNotMatch(filename, /\//u);
  });

  test('defines audience-specific inclusion, exclusion, redaction, attachment, and follow-up previews', () => {
    assert.deepEqual(
      RESPONSE_PACKET_PROFILES.map((profile) => profile.id),
      ['registrar', 'registry', 'network_hosting', 'security_contact', 'application_platform', 'browser_blocklist', 'internal_soc'],
    );
    let caseRecord = reviewedCase();
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      action: {
        type: 'network_hosting_report',
        recipient: 'Network abuse route',
        contactSource: 'Network registration',
        routeObservedAt: NOW,
      },
    }, NOW).record;
    const actionId = caseRecord.actions.find((action) => action.type === 'network_hosting_report')!.id;
    const preview = buildResponsePacketProfilePreview(caseRecord, {
      profile: 'network_hosting',
      category: 'Credential phishing',
      abusiveUrls: ['https://report.example/sign-in'],
      observedAt: NOW,
      actionId,
      contacts: [],
    });
    assert.equal(preview.id, 'network_hosting');
    assert.match(preview.audience, /Hosting provider/u);
    assert.ok(preview.includedEvidence.length > 0);
    assert.ok(preview.excludedEvidence.length > 0);
    assert.ok(preview.redactions.length > 0);
    assert.ok(preview.attachments.length > 0);
    assert.ok(preview.followUpFields.length > 0);
    assert.doesNotMatch(preview.missingEvidence.join(' '), /contact route/u);
  });

  test('blocks an external packet when its selected action does not supply the required route', () => {
    const input = {
      profile: 'registry',
      category: 'Phishing',
      affectedParty: 'Example service',
      abusiveUrls: ['https://report.example/sign-in'],
      observedHarm: 'A credential request was observed.',
      observedAt: NOW,
      contacts: [{ kind: 'registrar', contact: 'abuse@example.test' }],
    };
    const preflight = buildCaseResponsePreflight(reviewedCase(), input, NOW);
    assert.equal(preflight.canExport, false);
    assert.equal(preflight.status, 'needs_input');
    assert.equal(
      preflight.checks.find((item) => item.id === 'profile_recipient')?.state,
      'block',
    );
  });

  test('requires a deliberately selected manual route for browser or blocklist packets', async () => {
    let caseRecord = reviewedCase();
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      action: {
        type: 'internal_review',
        recipient: 'Reviewed provider submission form',
        contactSource: 'Analyst-reviewed provider guidance',
        routeObservedAt: NOW,
      },
    }, NOW).record;
    const actionId = caseRecord.actions.find((action) => action.type === 'internal_review')!.id;
    const input = {
      ...packetInput(caseRecord),
      profile: 'browser_blocklist',
      actionId,
      selectedEvidencePinIds: [caseRecord.evidencePins[0]!.id],
    };
    const result = await buildCaseResponsePacket(caseRecord, input, NOW);
    assert.equal(result.json.preflight.canExport, true);
    assert.equal(result.json.recipientRoute?.kind, 'manual');
    assert.equal(result.json.recipientRoute?.actionId, actionId);
    assert.deepEqual(result.json.contacts, []);
  });

  test('admits each action route with model-default provenance and unknown observation time', async (t) => {
    for (const [type, kind] of [
      ['registrar_report', 'registrar'],
      ['registry_report', 'registry'],
      ['network_hosting_report', 'network_hosting'],
      ['security_contact_report', 'security_txt'],
      ['platform_report', 'application_platform'],
      ['defensive_control', 'manual'],
      ['internal_review', 'manual'],
    ] as const) await t.test(type, async () => {
      const record = createCase({
        domain: 'route.example',
        action: { type, recipient: 'Reserved review desk' },
      }, NOW);
      const input = { ...packetInput(record), profile: 'internal_soc' };
      const packet = (await buildCaseResponsePacket(record, input, NOW)).json;
      assert.equal(packet.recipientRoute?.kind, kind);
      assert.equal(packet.recipientRoute?.source, 'analyst_supplied');
      assert.equal(packet.recipientRoute?.observedAt, null);
      assert.equal(packet.recipientRoute?.reviewAfter, null);
      assert.doesNotThrow(() => validateCaseResponseReviewInputs(buildCaseResponseReviewInputs(record, input, NOW)));
      assert.doesNotThrow(() => validateOfflineArtifactStructure(CASE_RESPONSE_PACKET_SCHEMA, packet));
    });
  });

  test('retains route observation time across later action metadata edits', async () => {
    let caseRecord = reviewedCase();
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      action: {
        type: 'registrar_report',
        recipient: 'Draft registrar abuse desk',
        contactSource: 'Reviewed registration source',
        routeObservedAt: NOW,
      },
    }, '2026-07-28T02:30:00.000Z').record;
    const actionId = caseRecord.actions.find((action) => action.recipient === 'Draft registrar abuse desk')!.id;
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      actionUpdate: {
        id: actionId,
        recipient: 'Updated registrar abuse desk',
      },
    }, '2026-07-28T03:00:00.000Z').record;
    const result = await buildCaseResponsePacket(caseRecord, {
      ...packetInput(caseRecord),
      actionId,
      selectedEvidencePinIds: [caseRecord.evidencePins[0]!.id],
    }, '2026-07-28T03:00:00.000Z');
    assert.equal(result.json.recipientRoute?.observedAt, NOW);
    assert.equal(result.json.escalationHistory[0]?.routeObservedAt, NOW);
    assert.equal(result.json.recipientRoute?.contact, 'Updated registrar abuse desk');
  });

  test('binds application-platform packets to an explicit platform action and review deadline', async () => {
    let caseRecord = reviewedCase();
    caseRecord = updateCase([caseRecord], caseRecord.id, {
      action: {
        type: 'platform_report',
        recipient: 'Reviewed platform reporting form',
        contactSource: 'Official provider guidance',
        routeObservedAt: NOW,
        routeReviewAfter: '2026-07-29T00:00:00.000Z',
      },
    }, NOW).record;
    const action = caseRecord.actions.find((candidate) => candidate.type === 'platform_report')!;
    const input = {
      ...packetInput(caseRecord),
      profile: 'application_platform',
      actionId: action.id,
      selectedEvidencePinIds: [caseRecord.evidencePins[0]!.id],
    };
    const current = await buildCaseResponsePacket(caseRecord, input, '2026-07-28T23:59:59.000Z');
    assert.equal(current.json.profile.id, 'application_platform');
    assert.equal(current.json.recipientRoute?.kind, 'application_platform');
    assert.equal(current.json.recipientRoute?.reviewAfter, '2026-07-29T00:00:00.000Z');
    assert.equal(current.json.recipientRoute?.freshness, 'current');
    assert.equal(current.json.contacts[0]?.kind, 'application_platform');
    assert.match(current.markdown, /Route review after: 2026-07-29T00:00:00.000Z/u);

    const stale = await buildCaseResponsePacket(caseRecord, input, '2026-07-29T00:00:00.000Z');
    assert.equal(stale.json.recipientRoute?.freshness, 'stale');
    assert.equal(stale.json.readiness.rows.find((row) => row.id === 'recipient_route')?.state, 'stale');
  });
});
