import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as evidence from '../lib/evidence-export.mts';
import { buildCliEvidenceExport } from '../cli/export-evidence.mts';
import { validateLookupEvidenceArtifactStructure } from '../cli/offline-artifact-validation.mts';
import { parseLookupEvidenceReplay, type LookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { buildLookupEvidenceReplayDiff } from '../lib/lookup-evidence-replay-diff.mts';
import {
  buildLookupKeyFacts, eligibleLookupDate, lookupRegistrationCreatedObservations, registrationObservationClocks,
} from '../lib/lookup-key-facts.mts';
import { checkDomainAvailability } from '../lib/availability.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { parseRdap } from '../lib/rdap.mts';
import { recordValue } from './value-assertions.mts';
import { reviewPriorRegistration, selectRegistrationCreation } from '../packages/evidence/prior-registration.mts';
import {
  certificateChronologyEligibility, pageFieldEligibility, sourceEligibility,
} from '../packages/evidence/evidence-eligibility.mts';

// Every combination of collection state is run through the real evidence
// writer and replay reader, so no surface can classify a pair differently from
// the shared eligibility rules.

const saved = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v1.json', import.meta.url), 'utf8'));
const { buildLookupEvidence } = evidence;
const EARLIER = '2026-08-01T00:00:00.000Z', LATER = '2026-08-08T00:00:00.000Z';

const domain = 'example.test';
const older = '2018-01-01T00:00:00.000Z', newer = '2020-01-01T00:00:00.000Z', expiry = '2035-01-01T00:00:00.000Z';

test('portable evidence cannot upgrade discarded date qualifiers or replace the saved capture boundary', async () => {
  const between = '2026-08-03T00:00:00.000Z';
  const lifecycle = { createdDate: newer, expiryDate: expiry };
  const cases = [
    { parsed: { domain: 'other.example' } }, { parsed: { complete: false } }, { parsed: { truncated: true } },
    { parsed: { createdDateTruncated: true } }, { parsed: { createdDate: older } },
    { parsed: { lifecycle: { ...lifecycle, createdDateIso: 'invalid' } } },
    { parsed: { lifecycle: { ...lifecycle, createdDate: between } } },
    { fetchedAt: between }, { fetchedAt: 'invalid' }, { fetchedAt: older },
  ];
  for (const patch of cases) {
    const lookup = structuredClone(saved);
    Object.assign(lookup.rdap.parsed, { lifecycle }, patch.parsed);
    lookup.rdap.fetchedAt = patch.fetchedAt ?? EARLIER;
    const label = JSON.stringify(patch);
    assert.equal(eligibleLookupDate(lookup, 'createdDate'), undefined, label);
    const exported = buildCliEvidenceExport(JSON.stringify(lookup), evidence, LATER);
    const replay = await parseLookupEvidenceReplay(JSON.stringify(exported), { includeCasePageContext: true });
    assert.equal(replay.registrationCreation, undefined, label);
    assert.equal(replay.caseEvidence?.createdDate ?? null, null, label);
    if (patch.fetchedAt === older) assert.equal(replay.caseEvidence?.expiryDate, expiry);
  }
  const lookup = structuredClone(saved);
  lookup.diagnostics.rdap.observedAt = older;
  lookup.diagnostics.rdap.registrar = { fetchedAt: 'invalid' };
  lookup.rdap.parsed.lifecycle = lifecycle;
  lookup.whois.chain = [{ queriedAt: EARLIER }];
  lookup.whois.parsed.createdDate = newer;
  assert.deepEqual(registrationObservationClocks(lookup), {
    rdapFetchedAt: older, registrarFetchedAt: '', whoisQueriedAt: EARLIER, generatedAt: EARLIER,
  });
  const rejected = buildLookupEvidence(lookup, { generatedAt: LATER }).diagnostics.rdap.registrar;
  assert.equal(rejected?.timeStatus, 'rejected');
  assert.equal(rejected?.fetchedAt, null);
  assert.equal(eligibleLookupDate(lookup, 'createdDate')?.source, 'WHOIS');
  for (const patch of [{ domainName: 'other.example' }, { createdDateTruncated: true }, { createdDate: between }]) {
    const sample = structuredClone(lookup);
    Object.assign(sample.whois.parsed, patch);
    assert.equal(eligibleLookupDate(sample, 'createdDate'), undefined);
    const exported = buildLookupEvidence(sample, { generatedAt: LATER });
    validateLookupEvidenceArtifactStructure(exported);
    assert.equal((await parseLookupEvidenceReplay(JSON.stringify(exported))).registrationCreation, undefined);
  }
});

test('a discarded registrar date qualifier cannot become a conflict in the portable comparison', () => {
  const sample = structuredClone(saved);
  sample.rdap.parsed.lifecycle = { createdDate: older, expiryDate: expiry };
  sample.rdap.registrarRdap = {
    status: 'success', fetchedAt: EARLIER, parsed: { domain, lifecycle: { createdDate: newer, expiryDate: expiry } },
  };
  for (const createdDateTruncated of [false, true]) {
    sample.rdap.registrarRdap.parsed.createdDateTruncated = createdDateTruncated;
    const exported = buildLookupEvidence(sample, { generatedAt: LATER });
    validateLookupEvidenceArtifactStructure(exported);
    const fields = exported.analysis.registrarPublicationComparison?.fields;
    assert.equal(fields?.find(item => item.label === 'Created')?.status, createdDateTruncated ? 'registrar_incomplete' : 'conflict');
    assert.equal(fields?.find(item => item.label === 'Expires')?.status, 'equivalent');
  }
});

test('reordered registration events agree across comparison, portable replay and historical verification', async () => {
  const sample = structuredClone(saved);
  sample.rdap.fetchedAt = EARLIER;
  sample.whois.parsed.createdDate = older;
  const events = [newer, older].map(date => ({ action: 'registration', date }));
  sample.rdap.parsed.events = events.slice(0, 1);
  const stale = buildLookupEvidence(sample, { generatedAt: LATER });
  assert.equal(stale.analysis.registryComparison.fields.find(row => row.label === 'Created')?.status, 'conflict');
  recordValue(stale.sources.rdap.parsed).events = events;
  assert.throws(() => validateLookupEvidenceArtifactStructure(stale), /registry comparison derivation/u);

  const bytes = readFileSync(new URL('./fixtures/lookup-evidence-v31-events.json', import.meta.url));
  const historical = JSON.parse(bytes.toString('utf8'));
  assert.equal(historical.schemaVersion, 31);
  assert.deepEqual(historical.sources.rdap.parsed.events, events);
  assert.deepEqual(historical.analysis.registryComparison, stale.analysis.registryComparison);
  validateLookupEvidenceArtifactStructure(historical);
  const replay = await parseLookupEvidenceReplay(bytes, { includeCasePageContext: true });
  assert.equal(replay.caseEvidence?.createdDate, older);
  assert.equal(replay.contradictions.some(item => item.includes('Created')), false);
  for (const order of [events, [...events].reverse()]) {
    sample.rdap.parsed.events = order;
    const current = buildLookupEvidence(sample, { generatedAt: LATER });
    validateLookupEvidenceArtifactStructure(current);
    assert.equal(current.analysis.registryComparison.fields.find(row => row.label === 'Created')?.status, 'equivalent');
    const mixed = structuredClone(current);
    mixed.analysis.registryInsights = stale.analysis.registryInsights;
    assert.throws(() => validateLookupEvidenceArtifactStructure(mixed), /registry insight derivation/u);
  }
});

async function registryCapture(parsed: unknown, fetchedAt = EARLIER, generatedAt = LATER) {
  const rdap = { upstreamStatus: 200, parsed, fetchedAt };
  const availability = recordValue(await checkDomainAvailability(domain, {
    featurePolicy: networkFeaturePolicy({}), fast: true, rdapRecord: rdap, dnsDelegation: null,
  }));
  const diagnostics = { rdap: { status: 'success', fetchedAt }, whois: { status: 'skipped' }, availability: { status: 'complete' } };
  const lookup = { type: 'domain', query: domain, registrableDomain: domain, generatedAt, diagnostics, availability, rdap };
  const replay = await parseLookupEvidenceReplay(JSON.stringify(buildLookupEvidence(lookup, { generatedAt })), { includeCasePageContext: true });
  const fromLookup = selectRegistrationCreation(lookupRegistrationCreatedObservations(lookup));
  assert.deepEqual(replay.registrationCreation ?? null, fromLookup);
  assert.deepEqual(selectRegistrationCreation(lookupRegistrationCreatedObservations({ ...lookup, rdap: undefined })), fromLookup);
  return { lookup, replay, availability, fromLookup };
}

test('99, 100 and 101 events in either order qualify the same lifecycle across Fast, replay, Case and prior review', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(LATER) });
  for (const count of [99, 100, 101]) {
    const events = [
      { eventAction: 'registration', eventDate: newer },
      { eventAction: 'expiration', eventDate: expiry },
      ...Array.from({ length: count - 3 }, (_, i) => ({ eventAction: 'last changed', eventDate: new Date(Date.UTC(2021, 0, 1 + i)).toISOString() })),
      { eventAction: 'registration', eventDate: older },
    ];
    const complete = count <= 100;
    const sides: LookupEvidenceReplay[] = [];
    for (const order of [events, [...events].reverse()]) {
      const parsed = parseRdap('domain', { ldhName: domain, events: order });
      assert.ok(parsed);
      assert.equal(parsed.eventsTruncated, !complete);
      const { lookup, replay, availability, fromLookup } = await registryCapture(parsed);
      assert.equal(availability.state, 'registered');
      assert.equal(availability.createdDateIso, complete ? older : null);
      assert.equal(availability.expiryDateIso, complete ? expiry : null);
      assert.equal(availability.domainAgeDays != null, complete);
      assert.equal(availability.expiresInDays != null, complete);
      assert.equal(fromLookup?.createdAt ?? null, complete ? older : null);
      assert.equal(replay.caseEvidence?.createdDate, complete ? older : null);
      assert.equal(replay.caseEvidence?.expiryDate, complete ? expiry : null);
      const fact = buildLookupKeyFacts(lookup).find(item => item.id === 'registration.created');
      assert.ok(fact?.value, 'the source value is retained for inspection');
      assert.equal(fact.complete === false, !complete);
      assert.equal(reviewPriorRegistration({ registrationCreatedAt: fromLookup?.createdAt,
        observations: [{ source: 'web_archive', observedAt: '2019-01-01T00:00:00Z' }] }).state,
      complete ? 'no_earlier_observation' : 'not_comparable');
      sides.push(replay);
    }
    const row = buildLookupEvidenceReplayDiff(sides[0]!, sides[1]!).rows.find(item => item.id === 'fact:registration.created');
    assert.equal(row?.kind, complete ? 'unchanged' : 'collection_quality_difference');
  }
});

test('event-only fallback is deterministic, date-specific, and cannot promote contradictory clocks', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(LATER) });
  const events = [
    { action: 'registration', date: newer }, { action: 'expiration', date: '2028-01-01' },
    { action: 'registration', date: older }, { action: 'expiration', date: expiry },
  ];
  for (const order of [events, [...events].reverse()]) {
    const { replay, availability } = await registryCapture({ domain, events: order });
    assert.equal(replay.caseEvidence?.createdDate, older);
    assert.equal(replay.caseEvidence?.expiryDate, expiry);
    assert.equal(availability.createdDateIso, older);
    assert.equal(availability.expiryDateIso, expiry);
  }
  for (const lifecycle of [
    { createdDate: '2026-08-02', expiryDate: expiry }, // after observation, before export
    { createdDate: '2027-01-01', expiryDate: expiry }, // after both clocks
    { createdDate: older, createdDateIso: newer, expiryDate: expiry },
    { createdDate: '2025-02-29', expiryDate: expiry },
  ]) {
    const { fromLookup, replay } = await registryCapture({ domain, lifecycle });
    assert.equal(fromLookup, null);
    assert.equal(replay.caseEvidence?.createdDate, null);
    assert.equal(replay.caseEvidence?.expiryDate, expiry, 'ineligible creation does not invalidate a separate expiry');
  }
  const afterExport = await registryCapture({ domain, events }, LATER, EARLIER);
  assert.equal(afterExport.fromLookup, null);
  assert.equal(afterExport.replay.caseEvidence, undefined);
  const serverLimited = await registryCapture({ domain, events, serverTruncated: true });
  assert.equal(serverLimited.fromLookup, null);
  assert.equal(serverLimited.availability.expiryDateIso, null);
});

test('decision-only dates retain their source limits and cannot override a contradictory or partial publication', () => {
  const from = (parsed: unknown, dates = {}, whois = {}) => selectRegistrationCreation(lookupRegistrationCreatedObservations({
    type: 'domain', generatedAt: LATER, diagnostics: { rdap: { status: 'success', fetchedAt: EARLIER }, whois: { status: 'complete' } },
    rdap: { parsed }, whois: { parsed: whois }, availability: { source: 'rdap', createdDate: newer, ...dates },
  }));
  assert.deepEqual(from({}), { createdAt: newer, source: 'Registry RDAP' });
  assert.equal(from({ eventsTruncated: true }), null);
  assert.equal(from({ serverTruncated: true }), null);
  assert.equal(from({ lifecycle: { createdDate: older, createdDateIso: newer } }), null);
  assert.equal(from({}, { createdDateIso: older }), null);
  assert.equal(from({}, { eventsTruncated: true }), null);
  assert.equal(from({}, { createdDate: '2026-08-03' }), null);
  assert.equal(from({ eventsTruncated: true }, {}, { createdDate: older, fieldsTruncated: ['createdDate'] }), null);
  assert.equal(from({ eventsTruncated: true }, {}, { createdDate: older, chainStatus: 'partial' }), null);
  assert.deepEqual(from({ eventsTruncated: true }, {}, { createdDate: older }), { createdAt: older, source: 'WHOIS' });
});

test('source eligibility separates failed, incomplete and unrecorded states', () => {
  const cases: Array<[string, boolean | null, boolean, string | null]> = [
    ['success', true, false, null], ['complete', null, false, null], ['provided', true, true, null],
    ['success', null, true, 'source_state_unknown'], ['success', false, false, 'source_incomplete'],
    ['partial', true, false, 'source_incomplete'], ['error', null, false, 'source_failed'],
    ['timeout', null, false, 'source_failed'], ['not found', true, false, 'source_failed'],
    ['', null, false, 'source_state_unknown'], ['reported', null, false, 'source_state_unknown'],
  ];
  for (const [state, complete, requireExplicitComplete, reason] of cases) {
    assert.equal(sourceEligibility({ state, complete }, { requireExplicitComplete }).reason, reason, `${state}/${complete}/${requireExplicitComplete}`);
  }
  assert.equal(sourceEligibility(null).reason, 'source_state_unknown');
  assert.equal(certificateChronologyEligibility({ firstObservedAt: '2020-01-01T00:00:00.000Z' }).eligible, true);
  assert.equal(certificateChronologyEligibility({ firstObservedAt: '2020-01-01T00:00:00.000Z', chronologyContradicted: true }).reason, 'chronology_contradictory');
  assert.equal(certificateChronologyEligibility({ firstObservedAt: null }).reason, 'value_unusable');
});

type PageVariant = Readonly<{ label: string; page: Record<string, unknown>; quality?: 'complete' | 'partial' | 'unavailable' }>;
const PAGE_VARIANTS: readonly PageVariant[] = [
  { label: 'explicitly complete page, no retained quality', page: { status: 'success', complete: true } },
  { label: 'successful page without a completeness flag', page: { status: 'success' } },
  { label: 'partial page, no retained quality', page: { status: 'partial', complete: false } },
  { label: 'unavailable page, no retained quality', page: { status: 'unavailable' } },
  { label: 'complete retained quality', page: { status: 'success', complete: true }, quality: 'complete' },
  { label: 'partial retained quality', page: { status: 'partial', complete: false }, quality: 'partial' },
  { label: 'unavailable retained quality', page: { status: 'unavailable' }, quality: 'unavailable' },
];

async function pageCapture(variant: PageVariant, hasPasswordField: boolean, observedAt: string) {
  const lookup = structuredClone(saved);
  lookup.generatedAt = observedAt;
  Object.assign(lookup.availability, {
    hasPasswordField,
    pageIdentity: { ...variant.page, observedAt },
    ...(variant.quality ? { webCollectionQuality: {
      version: 1, page: variant.quality, favicon: 'complete', combined: variant.quality === 'complete' ? 'complete' : 'partial',
    } } : {}),
  });
  const replay = await parseLookupEvidenceReplay(JSON.stringify(buildLookupEvidence(lookup, { generatedAt: observedAt, idnAnalysis: null })));
  return { variant, value: hasPasswordField, replay };
}

function eligible(replay: LookupEvidenceReplay) {
  return pageFieldEligibility('hasPasswordField', replay.webCollection, replay.sources.find((item) => item.id === 'page-identity')).eligible;
}

test('every page collection pair is compared only when both sides are eligible', async () => {
  const left = await Promise.all(PAGE_VARIANTS.flatMap((variant) => [true, false].map((value) => pageCapture(variant, value, EARLIER))));
  const right = await Promise.all(PAGE_VARIANTS.flatMap((variant) => [true, false].map((value) => pageCapture(variant, value, LATER))));
  let compared = 0;
  for (const before of left) {
    // A negative cue from an ineligible collection is never projected as an observed absence.
    const fact = before.replay.facts.find((item) => item.id === 'page.password-field');
    assert.equal(fact?.value ?? null, before.value || eligible(before.replay) ? String(before.value) : null, before.variant.label);
    for (const after of right) {
      const row = buildLookupEvidenceReplayDiff(before.replay, after.replay).rows.find((item) => item.id === 'fact:page.password-field');
      const bothEligible = eligible(before.replay) && eligible(after.replay);
      const projected = (capture: typeof before) => capture.value || eligible(capture.replay);
      // With neither side projecting the fact, there is nothing to compare and no row.
      const expected = !projected(before) && !projected(after) ? undefined
        : !bothEligible ? 'collection_quality_difference' : before.value === after.value ? 'unchanged' : 'observed_change';
      assert.equal(row?.kind, expected, `${before.variant.label}=${before.value} → ${after.variant.label}=${after.value}`);
      compared += 1;
    }
  }
  assert.equal(compared, 196);
});

test('a saved Lookup and its evidence export select the same creation date for every source combination', async () => {
  const rdapStates = [{ status: 'success' }, { status: 'success', complete: true }, { status: 'success', complete: false }, { status: 'partial', complete: false }, { status: 'error' }];
  const whoisStates = [{ status: 'complete' }, { status: 'complete', complete: false }, { status: 'partial', complete: false }, { status: 'error' }];
  let checked = 0;
  for (const rdap of rdapStates) {
    for (const whois of whoisStates) {
      const lookup = structuredClone(saved);
      lookup.diagnostics = { ...lookup.diagnostics, rdap, whois };
      lookup.rdap.parsed.lifecycle = { createdDateIso: '2024-09-01T00:00:00.000Z' };
      lookup.whois.parsed = { ...lookup.whois.parsed, createdDate: '2024-02-01T00:00:00Z' };
      const label = `RDAP ${JSON.stringify(rdap)} · WHOIS ${JSON.stringify(whois)}`;
      const fromSaved = selectRegistrationCreation(lookupRegistrationCreatedObservations(lookup).map((item) => ({
        source: item.source, value: item.value, sourceState: item.sourceState, complete: item.complete,
      })));
      // Expected from the shared rule alone: registry RDAP first, then WHOIS.
      const expected = sourceEligibility({ state: rdap.status, complete: rdap.complete ?? null }).eligible
        ? { createdAt: '2024-09-01T00:00:00.000Z', source: 'Registry RDAP' }
        : sourceEligibility({ state: whois.status, complete: whois.complete ?? null }).eligible
          ? { createdAt: '2024-02-01T00:00:00.000Z', source: 'WHOIS' } : null;
      assert.deepEqual(fromSaved, expected, `saved ${label}`);
      const exported = buildLookupEvidence(lookup, { generatedAt: EARLIER, idnAnalysis: null });
      checked += 1;
      const replay = await parseLookupEvidenceReplay(JSON.stringify(exported));
      assert.deepEqual(replay.registrationCreation ?? null, expected, `export ${label}`);
    }
  }
  assert.equal(checked, rdapStates.length * whoisStates.length);
});
