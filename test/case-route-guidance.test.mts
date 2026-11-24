import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { buildCaseExport, createCase, mergeCases, normalizeCaseStore, updateCase } from '../frontend/src/lib/analysis/case-model.ts';
import * as responsePacket from '../frontend/src/lib/analysis/case-response-packet.ts';
import { validateOfflineArtifactStructure } from '../cli/offline-artifact-validation.mts';
import {
  MAX_CASE_ROUTE_GUIDANCE_NOTES,
  MAX_CASE_ROUTE_GUIDANCE_NOTE_LENGTH,
  readCaseRouteGuidance,
} from '../packages/cases/case-route-guidance.mts';
import {
  ANALYST_CONTEXT_CASE_SCHEMA_VERSION,
  CASE_RESPONSE_PACKET_SCHEMA,
  CASE_SCHEMA_VERSION,
  ROUTE_GUIDANCE_CASE_SCHEMA_VERSION,
} from '../packages/contracts/case-portability.mts';

const NOW = '2026-08-22T00:00:00.000Z';
const LATER = '2026-08-23T00:00:00.000Z';
const GUIDANCE = Object.freeze({
  sourceUrl: 'https://registrar.example.test/report-abuse',
  notes: Object.freeze(['Include the exact URL and the observation time.', 'Name one abuse type per report.']),
  reviewAfter: '2027-04-22T00:00:00.000Z',
});
const ROUTE = Object.freeze({
  type: 'registrar_report', recipient: 'abuse@registrar.example.test', contactSource: 'Fixture registrar reporting guidance',
  routeObservedAt: NOW, routeReviewAfter: '2027-02-22T00:00:00.000Z', contactLimitations: ['Fixture route limitation.'],
});

function recorded(guidance: unknown = GUIDANCE) {
  const created = createCase({ domain: 'guided.example.test' }, NOW);
  return updateCase([created], created.id, { action: { ...ROUTE, routeGuidance: guidance } }, NOW).record;
}

function packetInput(actionId: string) {
  return {
    profile: 'registrar', category: 'Reserved fixture review', affectedParty: 'Example service',
    abusiveUrls: ['https://guided.example.test/review'], observedHarm: 'A reserved fixture condition was retained for review.',
    observedAt: NOW, actionId,
    readiness: {
      infrastructureResponsibility: { state: 'complete', detail: 'Reviewed.', limitations: [] },
      authorityReview: { state: 'complete', detail: 'Reviewed.', limitations: [] },
      contradictionsReview: { state: 'complete', detail: 'Reviewed.', limitations: [] },
      sourceLimitations: { state: 'complete', detail: 'Reviewed.', limitations: [] },
    },
  };
}

describe('recorded route guidance', () => {
  test('admits only exact, bounded guidance and refuses it before Case schema 23', () => {
    assert.equal(readCaseRouteGuidance(undefined), undefined);
    assert.deepEqual(readCaseRouteGuidance(GUIDANCE), GUIDANCE);
    assert.throws(() => readCaseRouteGuidance(GUIDANCE, ANALYST_CONTEXT_CASE_SCHEMA_VERSION), /requires Case schema 23/u);
    assert.doesNotThrow(() => readCaseRouteGuidance(GUIDANCE, ROUTE_GUIDANCE_CASE_SCHEMA_VERSION));
    for (const malformed of [
      { ...GUIDANCE, extra: true },
      { ...GUIDANCE, sourceUrl: 'http://registrar.example.test/report-abuse' },
      { ...GUIDANCE, sourceUrl: 'https://user:secret@registrar.example.test/' },
      { ...GUIDANCE, sourceUrl: 'not a url' },
      { ...GUIDANCE, reviewAfter: '2027-04-22' },
      { ...GUIDANCE, notes: [] },
      { ...GUIDANCE, notes: Array.from({ length: MAX_CASE_ROUTE_GUIDANCE_NOTES + 1 }, (_, index) => `Note ${index}`) },
      { ...GUIDANCE, notes: ['x'.repeat(MAX_CASE_ROUTE_GUIDANCE_NOTE_LENGTH + 1)] },
      { ...GUIDANCE, notes: ['Control\u0000character'] },
      { ...GUIDANCE, notes: [' Padded note'] },
      { ...GUIDANCE, notes: ['Repeated', 'Repeated'] },
    ]) assert.throws(() => readCaseRouteGuidance(malformed), /malformed/u, JSON.stringify(malformed));

    const record = recorded();
    assert.throws(() => normalizeCaseStore({ version: ANALYST_CONTEXT_CASE_SCHEMA_VERSION, cases: [record] }), /requires Case schema 23/u);
  });

  test('is kept on the recorded route through storage and export, and an action without it has no field', () => {
    const record = recorded();
    assert.deepEqual(record.actions[0]?.routeGuidance, GUIDANCE);
    const exported = buildCaseExport([record], NOW);
    const imported = mergeCases([], exported).cases[0]!;
    assert.deepEqual(imported.actions[0]?.routeGuidance, GUIDANCE);
    assert.deepEqual(normalizeCaseStore({ version: ROUTE_GUIDANCE_CASE_SCHEMA_VERSION, cases: [imported] }).cases[0]!.actions[0]?.routeGuidance, GUIDANCE);

    const plain = createCase({ domain: 'plain.example.test' }, NOW);
    const withoutGuidance = updateCase([plain], plain.id, { action: ROUTE }, NOW).record;
    assert.equal(Object.hasOwn(withoutGuidance.actions[0]!, 'routeGuidance'), false);

    const fixture = JSON.parse(readFileSync(new URL('./fixtures/case-lifecycle/case-export-v23-route-guidance.json', import.meta.url), 'utf8'));
    const fromFixture = mergeCases([], fixture).cases;
    assert.ok(fromFixture[0]?.actions.some((action) => action.routeGuidance));
    assert.deepEqual(buildCaseExport(fromFixture, fixture.exportedAt), { ...fixture, version: CASE_SCHEMA_VERSION });
  });

  test('survives unrelated edits but not a change to the recipient', () => {
    const record = recorded();
    const actionId = record.actions[0]!.id;
    const dated = updateCase([record], record.id, { actionUpdate: { id: actionId, dueAt: LATER } }, LATER).record;
    assert.deepEqual(dated.actions[0]?.routeGuidance, GUIDANCE);
    const unchangedRecipient = updateCase([dated], dated.id, { actionUpdate: { id: actionId, recipient: ROUTE.recipient } }, LATER).record;
    assert.deepEqual(unchangedRecipient.actions[0]?.routeGuidance, GUIDANCE);
    const moved = updateCase([dated], dated.id, { actionUpdate: { id: actionId, recipient: 'abuse@other.example.test' } }, LATER).record;
    assert.equal(Object.hasOwn(moved.actions[0]!, 'routeGuidance'), false);
  });

  test('travels with the selected route into packets and review inputs, bound to its action', async () => {
    const record = recorded();
    const actionId = record.actions[0]!.id;
    const built = await responsePacket.buildCaseResponsePacket(record, packetInput(actionId), NOW);
    const packet = built.json as Record<string, unknown>;
    const route = packet.recipientRoute as Record<string, unknown>;
    assert.deepEqual(route.routeGuidance, GUIDANCE);
    assert.equal(route.reviewAfter, ROUTE.routeReviewAfter);
    assert.deepEqual((packet.escalationHistory as Record<string, unknown>[])[0]?.routeGuidance, GUIDANCE);
    assert.doesNotThrow(() => validateOfflineArtifactStructure(CASE_RESPONSE_PACKET_SCHEMA, packet));
    assert.equal(await responsePacket.verifyCaseResponsePacketIntegrity(packet), true);
    for (const note of GUIDANCE.notes) assert.ok(built.markdown.includes(note));
    // Markdown escapes the URL scheme separator, so match the host and path.
    assert.ok(built.markdown.includes('registrar.example.test/report-abuse'));
    assert.ok(built.markdown.includes(GUIDANCE.reviewAfter));

    const review = responsePacket.buildCaseResponseReviewInputs(record, packetInput(actionId), NOW) as Record<string, unknown>;
    assert.deepEqual((review.recipientRoute as Record<string, unknown>).routeGuidance, GUIDANCE);
    assert.doesNotThrow(() => responsePacket.validateCaseResponseReviewInputs(review));

    const changedPacket = structuredClone(packet);
    (changedPacket.escalationHistory as Record<string, unknown>[])[0]!.routeGuidance = { ...GUIDANCE, reviewAfter: LATER };
    assert.throws(() => validateOfflineArtifactStructure(CASE_RESPONSE_PACKET_SCHEMA, changedPacket), /recipient route must match its selected action/u);
    const changedReview = structuredClone(review);
    delete ((changedReview.recipientRoute as Record<string, unknown>).routeGuidance);
    assert.throws(() => responsePacket.validateCaseResponseReviewInputs(changedReview), /recipient route must match its selected action/u);
  });
});
