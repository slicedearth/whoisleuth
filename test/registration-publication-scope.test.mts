import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { compareLookupDocument, projectCliLookupComparisonInput } from '../cli/compare.mts';
import { buildCliLookupBrief, formatCliLookupBrief } from '../cli/lookup-brief.mts';
import { buildCliLookupTimeline, formatCliLookupTimeline } from '../cli/lookup-timeline.mts';
import { buildCliLookupReconciliation, formatCliLookupReconciliation } from '../cli/lookup-reconcile.mts';
import { domainControlObservationFromSavedLookup } from '../cli/domain-control-observations.mts';
import { buildCliLookupDiff, formatCliLookupDiff, projectLookupComparison } from '../cli/lookup-diff.mts';
import { buildCliPriorRegistration } from '../cli/prior-registration.mts';
import { buildCliLookupDocument, parseSavedLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildLookupWatchlistRecord } from '../frontend/src/lib/analysis/lookup-watchlist-handoff.ts';
import { appendWatchlistScan } from '../packages/workspace/watchlist-history.mts';
import { normalizeBulkScanResult } from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { buildBulkPeerOutlierMatrix } from '../frontend/src/lib/analysis/bulk-peer-outliers.ts';
import { fromBulkSessionResult, toBulkSessionResult, type ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { buildLookupCheckpointFacts, compareCheckpointFacts } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { projectLookupLifecycle } from '../frontend/src/lib/analysis/lookup-lifecycle-display.ts';
import { buildLookupRouteAnalysis } from '../frontend/src/lib/analysis/lookup-route-analysis.ts';
import { buildLookupSummaryModel } from '../frontend/src/lib/analysis/lookup-summary-model.ts';
import { validateLookupEvidenceArtifactStructure } from '../cli/artifact-validation/lookup-evidence.mts';
import whoisRegistryFixtures from '../fixtures/whois-registry-fixtures.mts';
import { classifyQuery } from '../lib/classify.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { buildLookupKeyFacts, eligibleLookupDate, lookupKeyFactProvenance, lookupRegistrationCreatedObservations } from '../lib/lookup-key-facts.mts';
import { buildLookupReadableReport, projectLookupForReadableReport } from '../lib/lookup-readable-report.mts';
import {
  createLookupHttpResponse, createLookupViewModel, parseCompactLookupHttpResponse, parseLookupHttpResponse,
} from '../lib/lookup-response-contract.mts';
import { runUnifiedLookup } from '../lib/lookup.mts';
import { parseRdap } from '../lib/rdap.mts';
import { compareRdapPublications, compareRegistrySources } from '../lib/registry-comparison.mts';
import { parseWhoisChain } from '../lib/whois.mts';
import { compareCaseEvidence, openOrCreateCase } from '../packages/cases/case-model.mts';
import { sourceEligibility } from '../packages/evidence/evidence-eligibility.mts';
import { selectRegistrationCreation } from '../packages/evidence/prior-registration.mts';
import { publishedRegistration } from '../packages/evidence/registration-nameservers.mts';
import { buildBulkDomainComparison } from '../packages/investigation/bulk-domain-comparison.mts';
import { normalizeBulkSessionResult } from '../packages/workspace/bulk-session-model.mts';
import { applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, planWatchlistUpdate } from '../packages/workspace/watchlist-store.mts';

const DOMAIN = 'example.com';
const NOW = '2026-08-02T00:00:06.000Z';
const query = classifyQuery(DOMAIN);
type Row = Record<string, unknown>;
/** The domain each publication names. A null WHOIS name means that WHOIS found no registration. */
type Names = Readonly<{ rdap?: string | undefined; whois?: string | null | undefined }>;
type Collected = { rdap: Row; whois: Row; availability: Row; diagnostics: Record<'rdap' | 'whois', Row>; registryInsights: Row };

// RDAP was registered in 2001 and WHOIS in 2020, so a year identifies the publication a reader used.
const YEARS = { rdap: '2001', whois: '2020' };
const certificates = JSON.stringify({ schema: 'whoisleuth.cli.ct-search', version: 1, generatedAt: NOW, keyword: 'example', certCount: 1, truncated: false,
  matches: [{ domain: DOMAIN, hostnames: [DOMAIN], firstObservedAt: '2019-06-10T12:00:00.000Z', lastObservedAt: NOW, certificateCount: 1 }] });

/** One collection, in every form that a reader accepts. `alter` changes the collected answer before it is saved or sent. */
async function capture(t: TestContext, names: Names & { fetchedAt?: string; eventDate?: string }, alter: (lookup: Collected) => void = () => {}) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) });
  const collectors = {
    featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
    fetchRdapRecord: async () => ({ upstreamStatus: 200, fetchedAt: names.fetchedAt ?? NOW, data: {}, parsed: parseRdap('domain', {
      objectClassName: 'domain', ...(names.rdap ? { ldhName: names.rdap } : {}), status: ['client transfer prohibited'],
      events: [['registration', names.eventDate ?? '2001-01-01T00:00:00Z'], ['expiration', '2026-08-20T00:00:00Z'], ['last changed', names.eventDate ?? '2005-01-01T00:00:00Z']]
        .map(([eventAction, eventDate]) => ({ eventAction, eventDate })),
      entities: [{ objectClassName: 'entity', roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Registry Registrar']]] }],
    }) }),
    buildWhoisChain: async () => [{ server: 'whois.iana.org', response: 'refer: whois.registry.example' }, {
      server: 'whois.registry.example', queriedAt: NOW, response: names.whois === null ? 'No match for domain "EXAMPLE.COM".' : [...(names.whois ? [`Domain Name: ${names.whois}`] : []),
        'Creation Date: 2020-01-01T00:00:00Z', 'Registry Expiry Date: 2031-01-01T00:00:00Z', 'Updated Date: 2022-01-01T00:00:00Z', 'Registrar: Directory Registrar', 'Name Server: ns1.example.com'].join('\n'),
    }],
  };
  const collect = (compact: boolean) => runUnifiedLookup(query, { compact, ...collectors } as unknown as Parameters<typeof runUnifiedLookup>[1]);
  const result = JSON.parse(JSON.stringify(await collect(false)));
  alter(result);
  const http = parseLookupHttpResponse(createLookupHttpResponse(DOMAIN, query, result));
  assert.ok(http.ok);
  const saved = parseSavedLookupDocument(serializeCliLookupDocument(buildCliLookupDocument(DOMAIN, query, result, NOW, 'deep')));
  return { http: http.value, saved, portable: buildLookupEvidence(saved, { generatedAt: NOW, idnAnalysis: null }), collectCompact: () => collect(true) };
}

type Capture = Awaited<ReturnType<typeof capture>>;
const analyse = ({ http }: Capture) => buildLookupRouteAnalysis({
  now: NOW, result: http, lookupView: createLookupViewModel(http), profile: null, task: 'acquisition', completedLookupDepth: 'deep',
});

/** The creation date each reader treats as evidence, by the year it was published, and the prior-registration results. */
async function creationEvidence(collected: Capture) {
  const { http, saved, portable } = collected;
  const year = (value: unknown) => typeof value === 'string' ? value.slice(0, 4) : null;
  const prior = async (document: unknown) => {
    const { registrationSource, review } = await buildCliPriorRegistration({ registration: JSON.stringify(document), certificateResults: certificates }, NOW);
    return [registrationSource, year(review.registrationCreatedAt), review.state];
  };
  const replayed = (await parseLookupEvidenceReplay(JSON.stringify(portable))).facts.find(fact => fact.id === 'registration.created');
  const compared = projectLookupComparison(saved).comparison.fields.find(field => field.id === 'created');
  const checkpoint = buildLookupCheckpointFacts(http).find(fact => fact.field === 'registration.created');
  const shown = buildLookupKeyFacts(saved).find(fact => fact.id === 'registration.created');
  return {
    years: {
      browser: year(selectRegistrationCreation(lookupRegistrationCreatedObservations(http))?.createdAt),
      lifecycle: year(projectLookupLifecycle(http).dates.created),
      keyFacts: shown && sourceEligibility({ state: shown.sourceState, complete: shown.complete }).eligible ? year(shown.value) : null,
      brief: year(buildCliLookupBrief(JSON.stringify(saved), NOW).facts.find(fact => fact.id === 'created')?.value),
      case: year(analyse(collected).caseEvidence.createdDate),
      checkpoint: checkpoint?.completeness === 'complete' ? year(checkpoint.value) : null,
      replay: replayed && sourceEligibility({ state: replayed.sourceState, complete: replayed.sourceComplete }).eligible ? year(replayed.value) : null,
      diff: compared?.limitation ? null : year(compared?.value),
    },
    priorRegistration: { saved: await prior(saved), portable: await prior(portable) },
  };
}

/** The full output of each reader, which also shows the source it chose for every value. */
async function outputs(collected: Capture) {
  const { saved, http, portable } = collected;
  const { caseEvidence, comparison, lookupSummary, lifecycleDates, acquisitionDueDiligence, dnsRehearsalEvidence } = analyse(collected);
  const { sources, facts } = await parseLookupEvidenceReplay(JSON.stringify(portable));
  return {
    caseEvidence, comparison, lookupSummary, lifecycleDates, acquisitionDueDiligence, dnsRehearsalEvidence, sources, facts,
    keyFacts: buildLookupKeyFacts(saved), brief: buildCliLookupBrief(JSON.stringify(saved), NOW).facts, diff: projectLookupComparison(saved).comparison,
    checkpoint: buildLookupCheckpointFacts(http), dates: await creationEvidence(collected), control: domainControlObservationFromSavedLookup(saved).fields,
    reconcile: compareLookupDocument(projectCliLookupComparisonInput(saved), compareRegistrySources, compareRdapPublications),
    // An export repeats the availability decision as it was collected.
    exported: { ...portable.analysis, availability: null },
    report: { ...buildLookupEvidence(projectLookupForReadableReport(http, NOW), { generatedAt: NOW, idnAnalysis: null }).analysis, availability: null },
  };
}

const sameYear = (value: string | null) => Object.fromEntries(
  ['browser', 'lifecycle', 'keyFacts', 'brief', 'case', 'checkpoint', 'replay', 'diff'].map(reader => [reader, value]));

test('every reader takes registration dates only from a publication that names the domain', async t => {
  for (const [names, source] of [
    [{ rdap: DOMAIN, whois: DOMAIN }, 'rdap'], [{ rdap: 'EXAMPLE.COM.', whois: undefined }, 'rdap'],
    [{ rdap: undefined, whois: DOMAIN }, 'whois'], [{ rdap: 'other.example', whois: DOMAIN }, 'whois'],
    [{ rdap: undefined, whois: undefined }, null], [{ rdap: 'other.example', whois: undefined }, null],
  ] as const) {
    const label = JSON.stringify(names);
    const { years, priorRegistration } = await creationEvidence(await capture(t, names));
    assert.deepEqual(years, sameYear(source && YEARS[source]), label);
    const expected = source === 'rdap' ? ['Registry RDAP', '2001', 'no_earlier_observation']
      : source === 'whois' ? ['WHOIS', '2020', 'earlier_observation'] : [null, null, 'not_comparable'];
    assert.deepEqual(priorRegistration, { saved: expected, portable: expected }, label);
  }
});

test('every reader prefers a published date to one that only the decision repeats', async t => {
  const without = (...sources: readonly ('rdap' | 'whois')[]) => (lookup: Collected) => {
    for (const source of sources) {
      const parsed = lookup[source].parsed as { lifecycle?: Row; events?: Row[] } & Row;
      for (const dates of [parsed, parsed.lifecycle ?? {}]) for (const key of ['createdDate', 'expiryDate', 'updatedDate']) { delete dates[key]; delete dates[`${key}Iso`]; }
      if (parsed.events) parsed.events = [];
    }
  };
  const view = async (names: Names, alter: Parameters<typeof capture>[2]) => {
    const collected = await capture(t, names, alter);
    const dated = (source: unknown, value: unknown) => typeof value === 'string' ? `${source} ${value.slice(0, 4)}` : null;
    const { caseEvidence, lookupSummary, acquisitionDueDiligence } = analyse(collected);
    const { created, expires, updated } = projectLookupLifecycle(collected.http).facts;
    const keyFacts = buildLookupKeyFacts(collected.saved), brief = buildCliLookupBrief(JSON.stringify(collected.saved), NOW).facts;
    const { years, priorRegistration } = await creationEvidence(collected);
    return {
      lifecycle: [created, expires, updated].map(fact => dated(fact?.source, fact?.value)),
      keyFacts: ['created', 'expires'].map(id => keyFacts.find(fact => fact.id === `registration.${id}`)!).map(fact => dated(fact.source, fact.value)),
      brief: ['created', 'expires'].map(id => brief.find(fact => fact.id === id)).map(fact => dated(fact?.source.label, fact?.value)),
      history: [years.browser, ...[caseEvidence.createdDate, caseEvidence.expiryDate].map(date => date?.slice(0, 4) ?? null)],
      // The decision's day counts describe its own dates, so they are not shown beside a different one.
      dayCounts: lookupSummary.signals.filter(signal => /^(?:Domain age|Registration )/u.test(signal.label)).length,
      soon: acquisitionDueDiligence!.items.find(item => item.id === 'lifecycle')!.state === 'review',
      priorRegistration,
      decisions: [collected.http.availability, collected.saved.availability, collected.portable.analysis.availability]
        .map(item => item as Row).map(({ source, createdDateIso, expiryDateIso }) => [source, createdDateIso, expiryDateIso]),
    };
  };
  const from = (source: 'Registry RDAP' | 'WHOIS', updated: string | null, prior: unknown) => {
    const decided = source === 'Registry RDAP', years = decided ? ['2001', '2026'] : ['2020', '2031'];
    const dates = years.map(year => `${source} ${year}`);
    return { lifecycle: [...dates, updated], keyFacts: dates, brief: dates, history: [years[0], ...years], dayCounts: decided ? 2 : 0, soon: decided, priorRegistration: prior };
  };
  const fromWhois = ['WHOIS', '2020', 'earlier_observation'], fromDecision = ['Registry RDAP', '2001', 'no_earlier_observation'], none = [null, null, 'not_comparable'];
  const both = { rdap: DOMAIN, whois: DOMAIN };
  const published = from('WHOIS', 'WHOIS 2022', { saved: fromWhois, portable: fromWhois });
  // With no usable published date, the saved decision still supplies its own. The portable export keeps only published dates.
  const decided = from('Registry RDAP', null, { saved: fromDecision, portable: none });
  for (const [label, names, alter, expected] of [
    ['both publish dates', both, () => {}, from('Registry RDAP', 'Registry RDAP 2005', { saved: fromDecision, portable: fromDecision })],
    ['RDAP names the domain without a date', both, without('rdap'), published],
    ['RDAP names no domain and has no date', { whois: DOMAIN }, without('rdap'), published],
    ['neither publishes a date', both, without('rdap', 'whois'), decided],
    // The decision never states an updated date, so the unidentified one is still shown for context.
    ['WHOIS with the only date names no domain', { rdap: DOMAIN }, without('rdap'), { ...decided, lifecycle: [...decided.lifecycle.slice(0, 2), 'WHOIS 2022'] }],
    ['WHOIS with the only date was cut short', both, (lookup: Collected) => { without('rdap')(lookup); lookup.whois.truncated = true; }, decided],
    ['RDAP names no domain and WHOIS has no date', { whois: DOMAIN }, without('rdap', 'whois'), {
      lifecycle: [null, null, null], keyFacts: [null, null], brief: [null, null], history: [null, null, null], dayCounts: 0, soon: false,
      priorRegistration: { saved: none, portable: none } }],
  ] as const) {
    const { decisions, ...shown } = await view(names, alter);
    assert.deepEqual(shown, expected, label);
    // Whichever date is shown, the decision keeps its own source and dates.
    for (const decision of decisions) assert.deepEqual(decision, ['rdap', '2001-01-01T00:00:00.000Z', '2026-08-20T00:00:00.000Z'], label);
  }
});

test('no reader treats a limited answer as complete, whichever record holds the limit', async t => {
  const readers = async (alter: Parameters<typeof capture>[2]) => {
    const collected = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, alter);
    const { saved, http, portable } = collected;
    const { caseEvidence, comparison } = analyse(collected);
    // Only WHOIS lists nameservers. That is a difference from complete RDAP, but not from RDAP that may have omitted them.
    const onlyInWhois = (fields: readonly { label?: unknown; status?: unknown }[]) => fields.find(field => field.label === 'Name servers')?.status === 'whois_only';
    const reconciled = compareLookupDocument(projectCliLookupComparisonInput(saved), compareRegistrySources, compareRdapPublications);
    const shown = buildLookupKeyFacts(saved).find(fact => fact.id === 'registration.registrar')!;
    const brief = buildCliLookupBrief(JSON.stringify(saved), NOW).facts.find(fact => fact.id === 'registrar');
    return {
      keyFacts: sourceEligibility({ state: shown.sourceState, complete: shown.complete }).eligible,
      brief: brief !== undefined && sourceEligibility({ state: brief.source.state, complete: null }).eligible,
      diff: !projectLookupComparison(saved).comparison.fields.find(field => field.id === 'registrar')?.limitation,
      case: caseEvidence.registrar === 'Registry Registrar',
      checkpoint: buildLookupCheckpointFacts(http).find(fact => fact.field === 'registration.registrar')?.completeness === 'complete',
      browserComparison: onlyInWhois(comparison.fields), reconcile: onlyInWhois(reconciled.fields as []),
      replay: sourceEligibility((await parseLookupEvidenceReplay(JSON.stringify(portable))).sources.find(source => source.id === 'rdap')!).eligible,
    };
  };
  const all = (value: boolean, limited: Record<string, boolean>) => Object.fromEntries(Object.keys(limited).map(key => [key, value]));
  const complete = await readers(() => {});
  assert.deepEqual(complete, all(true, complete));
  for (const limit of [{ complete: false }, { truncated: true }]) {
    for (const holder of ['answer', 'diagnostic'] as const) {
      const limited = await readers(({ rdap, diagnostics }) => { Object.assign(holder === 'answer' ? rdap : diagnostics.rdap, limit); });
      assert.deepEqual(limited, all(false, limited), `${holder} ${JSON.stringify(limit)}`);
    }
    for (const source of ['rdap', 'whois'] as const) {
      const both = { rdap: DOMAIN, whois: DOMAIN };
      assert.deepEqual(await outputs(await capture(t, both, lookup => { Object.assign(lookup[source], limit); })),
        await outputs(await capture(t, both, ({ diagnostics }) => { Object.assign(diagnostics[source], limit); })), `${source} ${JSON.stringify(limit)}`);
    }
  }
  // A successful diagnostic does not override an answer that records another outcome. It reads as if the diagnostic had recorded it.
  for (const [answer, status] of [[{ status: 'partial' }, 'partial'], [{ status: 'error' }, 'error'], [{ error: 'Registry response was cut short.' }, 'error']] as const) {
    const label = JSON.stringify(answer);
    const limited = await readers(({ rdap }) => { Object.assign(rdap, answer); });
    assert.deepEqual(limited, all(false, limited), label);
    const [fromAnswer, fromDiagnostic] = await Promise.all([({ rdap }: Collected) => { Object.assign(rdap, answer); },
      ({ diagnostics }: Collected) => { diagnostics.rdap.status = status; }].map(async alter => {
      const { portable } = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, alter);
      return [portable.diagnostics.rdap?.status, (portable.sources.rdap as Row).parsed ?? null, portable.analysis.registryComparison];
    }));
    assert.deepEqual(fromAnswer, fromDiagnostic, label);
    assert.equal(fromAnswer![0], status, label);
  }
});

test('a completed not-found answer supplies no registration value, and its result is unchanged', async t => {
  const leftovers = { registrar: 'Directory Registrar', dnssec: 'signedDelegation', nameservers: ['ns1.example.com'], statuses: ['free', 'registered', 'locked', 'clientTransferProhibited'],
    contactsRedacted: true, other: { registered: true, names: ['ns1.example.com'] },
    createdDate: '2020-01-01T00:00:00Z', createdDateIso: '2020-01-01T00:00:00.000Z', expiryDate: '2026-08-20T00:00:00Z', expiryDateIso: '2026-08-20T00:00:00.000Z' };
  for (const domainName of [DOMAIN, undefined]) for (const rdapAvailable of [true, false]) {
    const label = JSON.stringify({ domainName, rdapAvailable });
    const collect = (values: object, decision: object) => capture(t, { rdap: DOMAIN, whois: null }, ({ rdap, whois, availability, diagnostics }) => {
      Object.assign(whois.parsed as Row, domainName ? { domainName } : {}, { statuses: ['free'] }, values);
      if (rdapAvailable) return;
      Object.assign(rdap, { parsed: null, error: 'Registry RDAP did not answer.' });
      diagnostics.rdap.status = 'error';
      // The decision repeats what WHOIS left behind.
      Object.assign(availability, { source: 'whois', expiresInDays: null }, decision);
    });
    const clean = await collect({}, { createdDate: null, createdDateIso: null, expiryDate: null, expiryDateIso: null, registrar: null, nameservers: [] });
    const { registrationStatus, notFound, chainStatus } = clean.http.whois.parsed as Row;
    assert.deepEqual([registrationStatus, notFound, chainStatus, (clean.http.diagnostics.whois as Row).status], ['not_found', true, 'complete', 'complete'], label);
    const expected = await outputs(clean);
    const left = await collect(leftovers, {});
    assert.deepEqual(await outputs(left), expected, label);
    // WHOIS still completed, and still reports the absence. Replay notes an answer that names no domain.
    const whois = expected.sources.find(source => source.id === 'whois');
    assert.deepEqual([whois?.state, whois?.complete], ['complete', domainName ? null : false], label);
    assert.deepEqual(left.portable.sources.whois, clean.portable.sources.whois, label);
    const { registrationStatus: result, statuses } = (left.portable.sources.whois as Row & { parsed: Row }).parsed;
    assert.deepEqual([result, statuses], ['not_found', ['free']], label);
    const prior = rdapAvailable ? ['Registry RDAP', '2001', 'no_earlier_observation'] : [null, null, 'not_comparable'];
    assert.deepEqual(expected.dates.priorRegistration, { saved: prior, portable: prior }, label);
    if (!rdapAvailable) {
      const created = expected.diff.fields.find(field => field.id === 'created');
      assert.deepEqual([created?.value, created?.limitation ?? null], [null, null], label);
    }
  }
});

test('an RDAP answer that contradicts its own success regains no value in an export', async t => {
  const collect = (whoisAvailable: boolean, alter: (lookup: Collected) => void) => capture(t, { rdap: DOMAIN, whois: DOMAIN }, lookup => {
    alter(lookup);
    if (whoisAvailable) return;
    Object.assign(lookup.whois, { parsed: null, error: 'The source did not answer.' });
    lookup.diagnostics.whois = { status: 'error' };
  });
  const review = async (collected: Capture) => {
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(JSON.parse(JSON.stringify(collected.portable))));
    const { sources } = await parseLookupEvidenceReplay(JSON.stringify(collected.portable));
    return { rdap: [collected.portable.diagnostics.rdap?.status, sources.find(source => source.id === 'rdap')?.state],
      prior: (await creationEvidence(collected)).priorRegistration };
  };
  const both = (prior: unknown) => ({ saved: prior, portable: prior });
  const fromRdap = both(['Registry RDAP', '2001', 'no_earlier_observation']), fromWhois = both(['WHOIS', '2020', 'earlier_observation']), none = both([null, null, 'not_comparable']);
  for (const whoisAvailable of [true, false]) {
    for (const marker of [{ registrationStatus: 'not_found' }, { registrationStatus: 'not_found', notFound: true }, { notFound: true }]) {
      const label = JSON.stringify({ marker, whoisAvailable });
      const collected = await collect(whoisAvailable, ({ rdap }) => { Object.assign(rdap.parsed as Row, marker); });
      assert.deepEqual(await review(collected), { rdap: ['partial', 'partial'], prior: whoisAvailable ? fromWhois : none }, label);
      assert.doesNotMatch(JSON.stringify(collected.portable.sources.rdap), /2001|2005|2026-08-20|Registry Registrar|transfer/iu, label);
      // The withheld values are unknown, so neither form reports that RDAP lacks what WHOIS published.
      const { comparison } = analyse(collected);
      for (const { fields } of [comparison, collected.portable.analysis.registryComparison] as unknown as { fields: Row[] }[]) {
        assert.equal(fields.some(field => field.status === 'whois_only' || field.status === 'conflict'), false, label);
      }
    }
    // An intact success and a real HTTP 404 keep their own meaning.
    const intact = await collect(whoisAvailable, ({ rdap }) => { Object.assign(rdap.parsed as Row, { registrationStatus: 'registered', notFound: false }); });
    assert.deepEqual(await review(intact), { rdap: ['success', 'success'], prior: fromRdap });
    const absent = await collect(whoisAvailable, ({ rdap, diagnostics, availability }) => {
      Object.assign(rdap, { upstreamStatus: 404, parsed: null });
      Object.assign(diagnostics.rdap, { status: 'not_found', httpStatus: 404 });
      availability.source = whoisAvailable ? 'whois' : 'rdap';
    });
    assert.deepEqual(await review(absent), { rdap: ['not_found', 'not found'], prior: whoisAvailable ? fromWhois : none });
  }
});

// Partial answers that still support their own dates: an RDAP omission elsewhere, and a WHOIS referral that failed.
const DATE_KEYS = ['createdDate', 'createdDateIso', 'expiryDate', 'expiryDateIso'];
const HOPS = { authoritativeHop: 'whois.registry.example', failedHop: 'whois.registrar.example', conflictingHop: null };
const PARTIAL = {
  rdap: ({ rdap, diagnostics }: Collected) => {
    Object.assign(rdap.parsed as Row, { noticesTruncated: true });
    Object.assign(diagnostics.rdap, { status: 'partial', httpStatus: 200 });
  },
  whois: ({ whois, availability, diagnostics }: Collected) => {
    const parsed = whois.parsed as Row;
    Object.assign(parsed, HOPS, { chainStatus: 'partial', statuses: ['clientTransferProhibited'] });
    Object.assign(diagnostics.whois, HOPS, { status: 'partial' });
    Object.assign(availability, { source: 'whois', registrar: { name: 'Directory Registrar' } });
    for (const key of DATE_KEYS) availability[key] = parsed[key] ?? null;
  },
};

test('no reader recovers a value from a partial answer that contradicts itself', async t => {
  const read = async (id: 'rdap' | 'whois', answer: Row = {}, publication: Row = {}) => {
    const collected = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, lookup => {
      const other = id === 'rdap' ? 'whois' : 'rdap';
      Object.assign(lookup[other], { parsed: null, error: 'The source did not answer.' });
      lookup.diagnostics[other] = { status: 'error' };
      PARTIAL[id](lookup);
      Object.assign(lookup[id], answer);
      Object.assign(lookup[id].parsed as Row, publication);
    });
    const { caseEvidence, dnsRehearsalEvidence, lifecycleDates } = analyse(collected);
    const year = (value: unknown) => typeof value === 'string' ? value.slice(0, 4) : null;
    const brief = buildCliLookupBrief(JSON.stringify(collected.saved), NOW).facts;
    return {
      created: [lifecycleDates.created, caseEvidence.createdDate, brief.find(fact => fact.id === 'created')?.value].map(year),
      expires: [lifecycleDates.expires, caseEvidence.expiryDate, brief.find(fact => fact.id === 'expires')?.value].map(year),
      registrar: caseEvidence.registrar, statuses: dnsRehearsalEvidence.currentRegistrationStatuses.length,
    };
  };
  const all = (value: string | null) => [value, value, value];
  const withheld = { created: all(null), expires: all(null), registrar: null, statuses: 0 };
  // A partial RDAP answer never supplies a Case registrar or a lock. A failed WHOIS referral leaves the registry's own values usable.
  assert.deepEqual(await read('rdap'), { created: all('2001'), expires: all('2026'), registrar: null, statuses: 0 });
  assert.deepEqual(await read('whois'), { created: all('2020'), expires: all('2031'), registrar: 'Directory Registrar', statuses: 1 });
  for (const id of ['rdap', 'whois'] as const) {
    for (const [answer, publication] of [[{ error: 'The source did not answer.' }, {}], [{ status: 'error' }, {}], [{ status: 'not_found' }, {}], [{ httpStatus: 404 }, {}],
      [{}, { registrationStatus: 'inconclusive' }], [{}, { registrationStatus: 'registered', notFound: true }]] as const) {
      assert.deepEqual(await read(id, answer, publication), withheld, JSON.stringify([id, answer, publication]));
    }
  }
});

test('every recorded not-found answer keeps all of its own content', () => {
  const negatives = whoisRegistryFixtures.map(fixture => JSON.parse(JSON.stringify(parseWhoisChain(fixture.chain))))
    .filter(parsed => parsed.registrationStatus === 'not_found');
  assert.ok(negatives.length > 50);
  for (const parsed of negatives) assert.deepEqual(publishedRegistration({ status: 'complete' }, { parsed }), parsed);
});

test('an answer that records no positive result supplies no registration history', async t => {
  const unavailable = (source: Row, diagnostic: Row) => {
    Object.assign(source, { parsed: null, error: 'The source did not answer.' });
    diagnostic.status = 'error';
  };
  const whoisOnly = (parsed: Row, removed: readonly string[] = []) => (lookup: Collected) => {
    unavailable(lookup.rdap, lookup.diagnostics.rdap);
    lookup.availability.source = 'whois';
    for (const key of removed) delete (lookup.whois.parsed as Row)[key];
    Object.assign(lookup.whois.parsed as Row, parsed);
  };
  const rdapOnly = (upstreamStatus: number) => (lookup: Collected) => {
    unavailable(lookup.whois, lookup.diagnostics.whois);
    for (const key of ['timeStatus', 'queriedAt']) delete lookup.diagnostics.whois[key];
    lookup.rdap.upstreamStatus = upstreamStatus;
  };
  const evidence = async (alter: (lookup: Collected) => void) => {
    const collected = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, alter);
    assert.doesNotThrow(() => validateLookupEvidenceArtifactStructure(JSON.parse(JSON.stringify(collected.portable))));
    return creationEvidence(collected);
  };
  const none = { years: sameYear(null), priorRegistration: { saved: [null, null, 'not_comparable'], portable: [null, null, 'not_comparable'] } };
  for (const [label, alter] of [
    ['a flag without a status', whoisOnly({ notFound: true }, ['registrationStatus'])], ['inconclusive', whoisOnly({ registrationStatus: 'inconclusive' })],
    ['a flag that contradicts the status', whoisOnly({ notFound: true })], ['an RDAP 404', rdapOnly(404)],
  ] as const) assert.deepEqual(await evidence(alter), none, label);

  // An older record without a status is not a contradiction.
  for (const alter of [whoisOnly({}), whoisOnly({}, ['registrationStatus', 'notFound'])]) {
    assert.deepEqual((await evidence(alter)).years, sameYear(YEARS.whois));
  }
  assert.deepEqual((await evidence(rdapOnly(200))).years, sameYear(YEARS.rdap));

  // Exports written before these limits were recorded still state the contradiction.
  const exported = async (alter: (sources: Record<'rdap' | 'whois', Row & { parsed: Row }>) => void, only: 'rdap' | 'whois') => {
    const { portable } = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, only === 'rdap' ? rdapOnly(200) : whoisOnly({}));
    const document = JSON.parse(JSON.stringify(portable));
    alter(document.sources);
    const { review } = await buildCliPriorRegistration({ registration: JSON.stringify(document), certificateResults: certificates }, NOW);
    return review.state;
  };
  assert.equal(await exported(() => {}, 'whois'), 'earlier_observation');
  assert.equal(await exported(({ whois }) => { whois.parsed.registrationStatus = 'inconclusive'; }, 'whois'), 'not_comparable');
  assert.equal(await exported(({ whois }) => { whois.parsed.registrationStatus = 'not_found'; }, 'whois'), 'not_comparable');
  assert.equal(await exported(() => {}, 'rdap'), 'no_earlier_observation');
  assert.equal(await exported(({ rdap }) => { rdap.httpStatus = 404; }, 'rdap'), 'not_comparable');
});

test('a Case takes its registrar from the publication that checkpoints and replay use, whichever source decided', async t => {
  type Decision = Readonly<{ source: string; name: string }>;
  const RDAP: Decision = { source: 'rdap', name: 'One' }, WHOIS: Decision = { source: 'whois', name: 'Two' };
  const collect = (decision: Decision, alter: (lookup: Collected) => void = () => {}) => capture(t, { rdap: DOMAIN, whois: DOMAIN }, lookup => {
    (lookup.rdap.parsed as Row).registrar = { name: 'One' };
    (lookup.whois.parsed as Row).registrar = 'Two';
    Object.assign(lookup.availability, { source: decision.source, registrar: { name: decision.name } });
    alter(lookup);
  });
  const registrars = async (collected: Capture) => {
    const { facts } = await parseLookupEvidenceReplay(JSON.stringify(collected.portable));
    return [analyse(collected).caseEvidence.registrar, buildLookupCheckpointFacts(collected.http).find(fact => fact.field === 'registration.registrar')?.value,
      facts.find(fact => fact.id === 'registration.registrar')?.value];
  };
  // The snapshot that a new Case stores. A refresh merges identical material, so each capture opens its own Case.
  const stored = (collected: Capture) => {
    const [snapshot] = openOrCreateCase([], { domain: DOMAIN, source: 'lookup', evidence: analyse(collected).caseEvidence }, NOW).record.evidenceHistory;
    assert.ok(snapshot);
    return snapshot;
  };
  const changes = (before: Capture, after: Capture) =>
    compareCaseEvidence(stored(before), stored(after)).filter(change => change.field === 'registrar').map(({ before: from, after: to }) => [from, to]);
  const first = await collect(RDAP), switched = await collect(WHOIS);
  for (const collected of [first, switched]) assert.deepEqual(await registrars(collected), ['One', 'One', 'One']);
  assert.deepEqual(changes(first, switched), []);
  const transferred = await collect({ source: 'rdap', name: 'Three' }, ({ rdap }) => { (rdap.parsed as Row).registrar = { name: 'Three' }; });
  assert.deepEqual(await registrars(transferred), ['Three', 'Three', 'Three']);
  assert.deepEqual(changes(first, transferred), []);
  const fallback = await collect(WHOIS, lookup => {
    lookup.rdap = {};
    lookup.diagnostics.rdap = { status: 'error' };
  });
  assert.equal(stored(fallback).registrar, 'Two');
  assert.notEqual(stored(first).createdDate, stored(fallback).createdDate);
  assert.ok(!compareCaseEvidence(stored(first), stored(fallback)).some(change => ['registrar', 'createdDate'].includes(change.field)));
  const later = (capture: Capture) => buildLookupCheckpointFacts(capture.http).map(fact => ({ ...fact, observedAt: '2026-08-03T00:00:00Z' }));
  const compare = (after: Capture) => compareCheckpointFacts(buildLookupCheckpointFacts(first.http), later(after))
    .find(item => item.field === 'registration.registrar')?.state;
  const monitor = (input: Capture) => buildLookupWatchlistRecord(DOMAIN, analyse(input).watchlistEvidence, 'deep');
  const initial = appendWatchlistScan(null, [monitor(first)], { checkedAt: NOW });
  const next = appendWatchlistScan(initial.entry, [monitor(fallback)], { checkedAt: '2026-08-03T00:00:00Z' });
  assert.equal(initial.entry.baseline[0]?.registrarName, 'One');
  assert.equal(next.entry.baseline[0]?.registrarName, 'One');
  assert.ok(!next.changes.some(row => ['registrarName', 'createdDate', 'nameservers'].includes(row.field)));
  assert.equal(compare(fallback), 'incomparable');
  assert.equal(compare(transferred), 'changed');

  // The decision cannot supply a registrar that its own publication, or the leading one, only partly supports.
  for (const decision of [RDAP, WHOIS]) for (const limit of [{ complete: false }, { truncated: true }]) {
    assert.equal(analyse(await collect(decision, ({ rdap }) => { Object.assign(rdap, limit); })).caseEvidence.registrar, null, JSON.stringify([decision, limit]));
  }
  // It still stands on its own where it came from neither publication, or where no publication states a registrar.
  assert.equal(analyse(await collect({ source: 'dns', name: 'Independent Registrar' }, ({ rdap }) => { rdap.complete = false; })).caseEvidence.registrar, 'Independent Registrar');
  const unstated = ({ rdap, whois }: Collected) => { delete (rdap.parsed as Row).registrar; delete (whois.parsed as Row).registrar; };
  assert.equal(analyse(await collect({ source: 'rdap', name: 'Decision Registrar' }, unstated)).caseEvidence.registrar, 'Decision Registrar');
  assert.equal(analyse(await collect(WHOIS, ({ rdap }) => { delete (rdap.parsed as Row).registrar; })).caseEvidence.registrar, 'Two');
});

test('each registration value is qualified by the source that supplied it, in live, saved and Monitor Bulk rows', async t => {
  const collected = await capture(t, { rdap: DOMAIN, whois: DOMAIN });
  const answer = JSON.stringify(await collected.collectCompact());
  type States = Readonly<{ rdap: string; whois: string }>;
  const live = (domain: string, registrar: string, source: string | undefined, states: States): ScanResult => {
    const compact = JSON.parse(answer);
    delete compact.whoisDates;
    Object.assign(compact.availability, { registrar: { name: registrar }, nameservers: ['ns1.' + registrar.toLowerCase() + '.example'], source });
    if (!source) delete compact.availability.source;
    for (const name of ['rdap', 'whois'] as const) compact.diagnostics[name] = { status: states[name] };
    const admitted = parseCompactLookupHttpResponse(createLookupHttpResponse(DOMAIN, query, compact), DOMAIN);
    assert.ok(admitted.ok);
    const row = normalizeBulkScanResult(admitted.value, { mode: 'fast', targetDomain: DOMAIN, profile: null, candidate: null });
    return { ...row, domain, saved: { ...row.saved, domain } };
  };
  const reopen = (row: ScanResult) => fromBulkSessionResult(normalizeBulkSessionResult(JSON.parse(JSON.stringify(toBulkSessionResult(row))))!);
  const complete: States = { rdap: 'complete', whois: 'complete' };
  for (const [label, source, states, usable] of [
    ['WHOIS supplied it and RDAP has no service', 'whois', { rdap: 'unsupported', whois: 'complete' }, true],
    ['WHOIS supplied it after RDAP failed', 'whois', { rdap: 'error', whois: 'complete' }, true],
    ['RDAP supplied it and WHOIS was limited', 'rdap', { rdap: 'complete', whois: 'partial' }, true],
    ['WHOIS supplied only part of it and RDAP succeeded', 'whois', { rdap: 'complete', whois: 'partial' }, false],
    ['RDAP supplied only part of it and WHOIS succeeded', 'rdap', { rdap: 'partial', whois: 'complete' }, false],
    ['a live delegation decided and RDAP succeeded', 'dns', complete, false],
    ['no supplier was recorded and both sources are complete', undefined, complete, true],
    ['no supplier was recorded and WHOIS was limited', undefined, { rdap: 'complete', whois: 'partial' }, false],
  ] as const) for (const form of [(row: ScanResult) => row, reopen]) {
    const subject = form(live('subject.example', 'Second', source, states));
    const peers = ['a', 'b', 'c', 'd'].map(name => form(live(name + '.example', 'First', 'rdap', complete)));

    const comparison = buildBulkDomainComparison(toBulkSessionResult(peers[0]!), toBulkSessionResult(subject));
    for (const id of ['registrar', 'nameservers']) {
      assert.equal(comparison?.rows.find(row => row.id === id)?.state === 'different', usable, label + ': ' + id);
    }
    const outliers = buildBulkPeerOutlierMatrix([...peers, subject]).rows.find(row => row.domain === subject.domain)?.findings.map(item => item.dimension) ?? [];
    assert.deepEqual([outliers.includes('registrar'), outliers.includes('nameserver_set')], [usable, usable], label);

    const plan = planWatchlistUpdate({}, 'Review', [{ ...subject.saved, sourceCoverage: subject.sourceCoverage }], 'fast', 'replace');
    const { watchlists } = applyReviewedWatchlistUpdate({}, plan, NOW);
    const stored = mergeWatchlistStores({}, JSON.parse(JSON.stringify(buildWatchlistExport(watchlists, NOW)))).watchlists.Review!;
    assert.deepEqual([stored.results[0]?.registrarName, stored.results[0]?.nameservers],
      usable ? ['Second', ['ns1.second.example']] : [null, []], label);
    // The label is kept only with a value, and an unrecorded supplier is never replaced by the source that succeeded.
    assert.equal(stored.results[0]?.registrationSource, usable ? source : undefined, label);
  }
});

test('a Lookup sent to Monitor keeps a WHOIS registration, and a different source later is not a change', async t => {
  const whoisOnly = (registrar: string, status = 'complete') => (lookup: Collected) => {
    lookup.rdap = {};
    lookup.diagnostics.rdap = { status: 'unsupported' };
    lookup.diagnostics.whois.status = status;
    (lookup.whois.parsed as Row).registrar = registrar;
    Object.assign(lookup.availability, { source: 'whois', registrar: { name: registrar } });
  };
  const record = async (alter?: (lookup: Collected) => void) =>
    buildLookupWatchlistRecord(DOMAIN, analyse(await capture(t, { rdap: DOMAIN, whois: DOMAIN }, alter)).watchlistEvidence, 'deep');
  const day = (date: number) => `2026-08-${String(date).padStart(2, '0')}T00:00:00.000Z`;
  const registration = (changes: readonly { field: string }[]) =>
    changes.map(change => change.field).filter(field => ['registrarName', 'createdDate', 'expiryDate', 'nameservers'].includes(field));

  const first = appendWatchlistScan(null, [await record(whoisOnly('Directory One'))], { checkedAt: day(3) });
  assert.equal(first.entry.baseline[0]?.registrarName, 'Directory One');
  assert.equal(first.entry.baseline[0]?.registrationSource, 'whois');
  const limited = appendWatchlistScan(first.entry, [await record(whoisOnly('Directory Two', 'partial'))], { checkedAt: day(4) });
  assert.deepEqual(registration(limited.changes), []);
  assert.equal(limited.entry.baseline[0]?.registrarName, 'Directory One');
  const switched = appendWatchlistScan(limited.entry, [await record()], { checkedAt: day(5) });
  assert.deepEqual(registration(switched.changes), []);
  assert.equal(switched.entry.baseline[0]?.registrarName, 'Directory One');
  // The first source answers again, so its new value is a change. So is a new value from the source seen last.
  const returned = appendWatchlistScan(switched.entry, [await record(whoisOnly('Directory Two'))], { checkedAt: day(6) });
  assert.deepEqual(registration(returned.changes), ['registrarName']);
  const repeated = appendWatchlistScan(switched.entry, [await record(({ rdap, availability }) => {
    (rdap.parsed as Row).registrar = availability.registrar = { name: 'Transferred' };
  })], { checkedAt: day(6) });
  assert.deepEqual(registration(repeated.changes), ['registrarName']);
});
test('a Lookup sent to Monitor withholds a limited registrar without losing the other source\'s nameservers', async t => {
  const names = { rdap: 'ns1.registry.example', whois: 'ns1.directory.example' };
  type Alter = (lookup: Collected) => void;
  // One source names the registrar and is partial. The other is complete and is the only one that lists nameservers.
  const collect = (limited: 'rdap' | 'whois', nameserver: string, alter: Alter = () => {}) => capture(t, { rdap: DOMAIN, whois: DOMAIN }, lookup => {
    const complete = limited === 'rdap' ? 'whois' : 'rdap';
    const registrar = { rdap: { name: 'Limited Registrar' }, whois: 'Limited Registrar' };
    Object.assign(lookup[limited].parsed as Row, { registrar: registrar[limited], nameservers: [] });
    delete (lookup[complete].parsed as Row).registrar;
    (lookup[complete].parsed as Row).nameservers = [nameserver];
    lookup.diagnostics[limited].status = 'partial';
    Object.assign(lookup.availability, { source: limited, registrar: { name: 'Limited Registrar' }, nameservers: [], privacyProtected: true });
    alter(lookup);
  });
  const handoff = (collected: Capture, observedAt: string) => {
    const { caseEvidence, watchlistEvidence } = analyse(collected);
    return { caseEvidence, row: { ...buildLookupWatchlistRecord(DOMAIN, watchlistEvidence, 'deep')!, observedAt } };
  };
  const save = (current: Parameters<typeof planWatchlistUpdate>[0], row: Parameters<typeof planWatchlistUpdate>[2][number]) => {
    const saved = applyReviewedWatchlistUpdate(current, planWatchlistUpdate(current, 'Review', [row], 'deep', 'merge'));
    const { watchlists } = mergeWatchlistStores({}, JSON.parse(JSON.stringify(buildWatchlistExport(saved.watchlists, NOW))));
    return { watchlists, entry: watchlists.Review!, changes: saved.changes.map(change => change.field) };
  };
  const later = '2026-08-03T00:00:00.000Z';
  const decisions: readonly Alter[] = [() => {}, ({ availability }) => { availability.complete = false; },
    ({ diagnostics }) => { Object.assign(diagnostics, { availability: { status: 'partial' } }); }];
  for (const limited of ['rdap', 'whois'] as const) for (const decision of decisions) {
    const supplier = limited === 'rdap' ? 'whois' : 'rdap', label = JSON.stringify([limited, decisions.indexOf(decision)]);
    const { caseEvidence, row } = handoff(await collect(limited, names[supplier], decision), NOW);
    assert.deepEqual([caseEvidence.registrar, caseEvidence.nameservers], [null, [names[supplier]]], label);
    // The registrar and nameservers known before this Lookup came from the same two sources.
    const known = save({}, { domain: DOMAIN, scanDepth: 'deep', observedAt: '2026-08-01T00:00:00.000Z', availability: 'registered', registrarName: 'Known Registrar',
      nameservers: ['ns1.known.example'], registrationSource: limited, registrationFieldSources: { nameservers: supplier } });
    const next = save(known.watchlists, row), stored = next.entry.results[0]!;
    assert.deepEqual([stored.registrarName, stored.nameservers, stored.registrationSource], [null, [names[supplier]], supplier], label);
    // The decision alone supplied the privacy status, so its limit still applies there.
    assert.equal(stored.privacyProtected, null, label);
    assert.ok(!Object.hasOwn(stored, 'qualifiedRegistrationFields'));
    assert.ok(next.changes.includes('nameservers') && !next.changes.includes('registrarName'), label);
    assert.deepEqual([next.entry.baseline[0]?.registrarName, next.entry.baseline[0]?.nameservers], ['Known Registrar', [names[supplier]]], label);
    const moved = save(next.watchlists, handoff(await collect(limited, 'ns2.moved.example', decision), later).row);
    assert.ok(moved.changes.includes('nameservers'), label);

    // The nameservers are withheld once their own source, or their own list, is limited.
    for (const limit of [lookup => { lookup.diagnostics[supplier].status = 'partial'; }, lookup => { lookup[supplier].complete = false; },
      lookup => { (lookup[supplier].parsed as Row).fieldsTruncated = ['nameservers']; }] satisfies Alter[]) {
      const withheld = handoff(await collect(limited, 'ns2.moved.example', lookup => { decision(lookup); limit(lookup); }), later);
      assert.deepEqual(withheld.caseEvidence.nameservers, [], label);
      const kept = save(next.watchlists, withheld.row);
      assert.deepEqual([kept.entry.results[0]?.nameservers, kept.entry.baseline[0]?.nameservers], [[], [names[supplier]]], label);
      assert.ok(!kept.changes.includes('nameservers'), label);
    }
  }
  // An omission elsewhere in the same answer does not limit its nameservers.
  const unrelated = handoff(await collect('rdap', names.whois, ({ whois }) => { (whois.parsed as Row).fieldsTruncated = ['statuses']; }), NOW);
  assert.deepEqual(save({}, unrelated.row).entry.results[0]?.nameservers, [names.whois]);
});

test('a calendar day after the registry check stays context even when the file is saved on that day', async t => {
  const day = '2026-08-02';
  const collect = (eventDate: string) => capture(t, { rdap: DOMAIN, whois: null, fetchedAt: '2026-08-01T17:00:00.000Z', eventDate });
  const captured = await collect(day);
  const result = await outputs(captured);
  const reason = /date only.*time zone/i;
  assert.deepEqual(result.dates.years, sameYear(null));
  assert.equal(result.lifecycleDates.updated, null);
  assert.ok(result.lifecycleDates.expires);
  const shown = result.keyFacts.find(item => item.id === 'registration.created')!;
  assert.equal(shown.value, day);
  assert.match(lookupKeyFactProvenance(shown), reason);
  for (const label of ['Created', 'Updated']) {
    assert.match(result.lookupSummary.facts.find(item => item.label === label)!.detail, reason);
  }
  assert.match(result.diff.fields.find(item => item.id === 'created')!.limitation!, reason);
  assert.match(formatCliLookupBrief(buildCliLookupBrief(JSON.stringify(captured.saved), NOW)), reason);
  const checkpoint = result.checkpoint.find(item => item.field === 'registration.created')!;
  assert.equal(checkpoint.value, day);
  assert.match(checkpoint.limitations.join(' '), reason);
  const replay = await parseLookupEvidenceReplay(JSON.stringify(captured.portable));
  assert.equal(replay.facts.find(item => item.id === 'registration.created')?.value, day);
  assert.match(replay.limitations.join(' '), reason);
  assert.match(buildLookupReadableReport(captured.http, { generatedAt: NOW, decisionFacts: analyse(captured).lookupDecisionFacts }), reason);

  const later = await collect(day + 'T00:00:00Z');
  assert.deepEqual((await creationEvidence(later)).years, sameYear(null));
  assert.doesNotMatch(lookupKeyFactProvenance(lookupRegistrationCreatedObservations(later.http)[0]!), reason);
  const earlier = await collect(day + 'T00:00:00+11:00');
  assert.deepEqual((await creationEvidence(earlier)).years, sameYear('2026'));
  assert.equal(analyse(earlier).lifecycleDates.updated, '2026-08-01T13:00:00.000Z');
  const left = JSON.stringify(captured.saved), right = JSON.stringify({ ...earlier.saved, generatedAt: '2026-08-02T00:00:07.000Z' });
  const at = '2026-08-02T00:00:08.000Z';
  assert.match(formatCliLookupDiff(buildCliLookupDiff(left, right, at, { domainMode: 'same' })), reason);
  assert.match(formatCliLookupReconciliation(buildCliLookupReconciliation([left, right], at)), reason);
  assert.match(formatCliLookupTimeline(buildCliLookupTimeline([left, right], at)), reason);
});

test('a second registrar prevents a first-match name or its decision copy from becoming evidence', async t => {
  const collect = (whois: string | null, stale: boolean) => capture(t, { rdap: DOMAIN, whois }, ({ rdap, availability }) => {
    const parsed = rdap.parsed as Row;
    const other = { ...parsed.registrar as Row, name: 'Second Registrar' };
    parsed.entitiesByRole = { registrar: [parsed.registrar, other] };
    if (!stale) parsed.registrar = availability.registrar = null;
  });
  const ambiguous = /multiple registrar/i;
  for (const stale of [false, true]) {
    const collected = await collect(null, stale);
    const result = await outputs(collected);
    const fact = result.keyFacts.find(item => item.id === 'registration.registrar')!;
    assert.equal(fact.value, null);
    assert.equal(fact.complete, false);
    assert.match(result.lookupSummary.facts.find(item => item.label === 'Registrar')!.value, ambiguous);
    assert.equal(result.comparison.fields.find(item => item.label === 'Registrar')?.rdapState, 'incomplete');
    assert.match(JSON.stringify(result.reconcile), ambiguous);
    assert.match(formatCliLookupBrief(buildCliLookupBrief(JSON.stringify(collected.saved), NOW)), ambiguous);
    const field = result.diff.fields.find(item => item.id === 'registrar')!;
    assert.equal(field.value, null);
    assert.match(field.limitation!, ambiguous);
    assert.equal(result.control.find(item => item.id === 'registrar')?.state, 'partial');
    assert.equal(result.caseEvidence.registrar, null);
    const checkpoint = result.checkpoint.find(item => item.field === 'registration.registrar')!;
    assert.equal(checkpoint.completeness, 'partial');
    assert.match(checkpoint.limitations.join(' '), ambiguous);
    assert.equal(result.facts.some(item => item.id === 'registration.registrar'), false);
    const report = buildLookupReadableReport(collected.http, { generatedAt: NOW, decisionFacts: analyse(collected).lookupDecisionFacts });
    assert.match(report, ambiguous);
    assert.doesNotMatch(report + JSON.stringify(collected.portable), /Registry Registrar|Second Registrar/);
    validateLookupEvidenceArtifactStructure(collected.portable);
  }

  const withDirectory = await collect(DOMAIN, true);
  const fallback = await outputs(withDirectory);
  const exported = withDirectory.portable.analysis.registryComparison as { fields: Row[] };
  const registrar = exported.fields.find(item => item.label === 'Registrar')!;
  assert.equal(registrar.status, 'rdap_incomplete');
  assert.match(String(registrar.rdapDisplay), ambiguous);
  assert.equal(fallback.caseEvidence.registrar, 'Directory Registrar');
  assert.equal(fallback.keyFacts.find(item => item.id === 'registration.registrar')?.source, 'WHOIS');
  assert.equal(fallback.checkpoint.find(item => item.field === 'registration.registrar')?.source, 'WHOIS');
  assert.equal(fallback.facts.find(item => item.id === 'registration.registrar')?.sourceId, 'whois');
  const report = buildLookupReadableReport(withDirectory.http, { generatedAt: NOW, decisionFacts: analyse(withDirectory).lookupDecisionFacts });
  assert.match(report, /Registrar:\*\* Not comparable\s+- \*\*RDAP:\*\* .*multiple registrar/i);

  const single = (await capture(t, { rdap: DOMAIN, whois: null })).saved;
  const middle = (await collect(null, false)).saved;
  const timeline = buildCliLookupTimeline([single, middle, single].map((item, index) =>
    JSON.stringify({ ...item, generatedAt: new Date(Date.parse(NOW) + index * 1000).toISOString() })), '2026-08-02T00:00:09.000Z');
  assert.deepEqual(timeline.transitions.map(item => item.comparison.rows.find(row => row.id === 'registrar')?.state),
    ['unavailable', 'unavailable', 'equal']);
  assert.match(formatCliLookupTimeline(timeline), ambiguous);
});

test('a whole-answer or registrar limit follows the comparison without suppressing independent fields', async t => {
  for (const [id, limit, expected] of [
    ['rdap', 'answer', 'rdap_incomplete'], ['whois', 'diagnostic', 'whois_incomplete'],
    ['rdap', 'role', 'rdap_incomplete'], ['rdap', 'combined', 'rdap_incomplete'], ['whois', 'unrelated', 'conflict'],
  ] as const) {
    const collected = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, lookup => {
      const parsed = lookup[id].parsed as Row;
      if (limit === 'answer') lookup[id].complete = false;
      if (limit === 'diagnostic') lookup.diagnostics[id].truncated = true;
      if (limit === 'role') parsed.truncatedEntityRoles = ['registrar'];
      if (limit === 'combined') {
        lookup.diagnostics[id].truncated = true;
        parsed.registrarTruncated = true;
      }
      if (limit === 'unrelated') {
        lookup.diagnostics[id].status = 'partial';
        parsed.fieldsTruncated = ['dnssec'];
      }
    });
    const result = await outputs(collected);
    for (const comparison of [result.comparison, result.reconcile, result.exported.registryComparison, result.report.registryComparison]) {
      const fields = (comparison as { fields: Row[] }).fields;
      assert.equal(fields.find(field => field.label === 'Registrar')?.status, expected, limit);
    }
    validateLookupEvidenceArtifactStructure(collected.portable);
    const replay = await parseLookupEvidenceReplay(JSON.stringify(collected.portable));
    assert.equal(replay.contradictions.some(note => note.includes('Registrar differs')), expected === 'conflict');
  }
});

test('the readable report compares the same publications as the portable export', async t => {
  const comparison = (evidence: Capture['portable']) => (evidence.analysis.registryComparison as unknown as { fields: { label: string; status: string }[] }).fields;
  const report = (collected: Capture) => ({
    fields: comparison(buildLookupEvidence(projectLookupForReadableReport(collected.http, NOW), { generatedAt: NOW, idnAnalysis: null })),
    text: buildLookupReadableReport(collected.http, { generatedAt: NOW, decisionFacts: analyse(collected).lookupDecisionFacts }),
  });
  const registrar = ({ fields }: ReturnType<typeof report>) => fields.find(field => field.label === 'Registrar')?.status;
  const both = await capture(t, { rdap: DOMAIN, whois: DOMAIN });
  assert.deepEqual(report(both).fields, comparison(both.portable));
  assert.equal(registrar(report(both)), 'conflict');
  for (const line of ['- **Registrar:** Directory Registrar', '  - **RDAP:** Registry Registrar', '  - **WHOIS:** Directory Registrar']) {
    assert.ok(report(both).text.split('\n').includes(line), line);
  }
  const whoisOnly = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, ({ rdap, availability, diagnostics }) => {
    Object.assign(rdap, { parsed: null, error: 'Registry RDAP did not answer.' });
    diagnostics.rdap.status = 'error';
    availability.source = 'whois';
  });
  assert.deepEqual(report(whoisOnly).fields, comparison(whoisOnly.portable));
  assert.ok(report(whoisOnly).text.split('\n').includes('- **Registrar:** Directory Registrar'));
  for (const limit of [{ fieldsTruncated: ['registrar'] }, { statusesTruncated: true }, { nameserversTruncated: true }]) {
    const limited = await capture(t, { rdap: DOMAIN, whois: DOMAIN }, ({ whois }) => { Object.assign(whois.parsed as Row, limit); });
    assert.deepEqual(report(limited).fields, comparison(limited.portable), JSON.stringify(limit));
    assert.notDeepEqual(report(limited).fields, report(both).fields, JSON.stringify(limit));
  }
});

test('a date from a publication without a domain name stays visible but supports no conclusion', async t => {
  const review = async (names: Names) => {
    const collected = await capture(t, names);
    const { lookupSummary, acquisitionDueDiligence, dnsRehearsalEvidence, lifecycleDates } = analyse(collected);
    return {
      shown: projectLookupLifecycle(collected.http).facts.expires?.value?.slice(0, 10) ?? null, evidence: lifecycleDates.expires?.slice(0, 10) ?? null,
      expirySignal: lookupSummary.signals.some(signal => signal.label.startsWith('Registration ')),
      ageSignal: lookupSummary.signals.some(signal => signal.label.startsWith('Domain age')),
      acquisition: acquisitionDueDiligence!.items.find(item => item.id === 'lifecycle')!.state,
      lock: dnsRehearsalEvidence.currentRegistrationStatuses.length > 0,
    };
  };
  const expiring = '2026-08-20';
  assert.deepEqual(await review({ rdap: DOMAIN, whois: undefined }),
    { shown: expiring, evidence: expiring, expirySignal: true, ageSignal: true, acquisition: 'review', lock: true });
  assert.deepEqual(await review({}),
    { shown: expiring, evidence: null, expirySignal: false, ageSignal: false, acquisition: 'unavailable', lock: false });
  // WHOIS that names the domain supplies its own expiry date instead of the one the decision repeats.
  assert.deepEqual(await review({ whois: DOMAIN }),
    { shown: '2031-01-01', evidence: '2031-01-01', expirySignal: false, ageSignal: false, acquisition: 'observed', lock: false });
});

test('a withheld date gives no age, countdown or review timing, and is not called unpublished', async t => {
  type Id = 'rdap' | 'whois';
  const removeDates = (parsed: Row) => {
    for (const key of ['lifecycle', 'events', ...DATE_KEYS]) delete parsed[key];
  };
  const collect = (id: Id, alter: (lookup: Collected, source: Row, parsed: Row) => void = () => {}, other: 'unavailable' | 'undated' = 'unavailable') =>
    capture(t, { rdap: DOMAIN, whois: DOMAIN }, lookup => {
      const second = id === 'rdap' ? 'whois' : 'rdap';
      if (other === 'unavailable') {
        Object.assign(lookup[second], { parsed: null, error: 'The source did not answer.' });
        lookup.diagnostics[second] = { status: 'error' };
      } else removeDates(lookup[second].parsed as Row);
      PARTIAL[id](lookup);
      Object.assign(lookup.availability, { domainAgeDays: 2405, expiresInDays: 8 });
      alter(lookup, lookup[id], lookup[id].parsed as Row);
    });
  const item = (collected: Capture, id: 'lifecycle' | 'transfer') => analyse(collected).acquisitionDueDiligence!.items.find(entry => entry.id === id)!;
  const timing = ({ signals }: ReturnType<typeof buildLookupSummaryModel>) =>
    ['Domain age', 'Registration '].map(label => signals.some(signal => signal.label.startsWith(label)));
  const read = (http: Capture['http'], collected: Capture) => {
    const { lookupSummary, lifecycleDates } = analyse({ ...collected, http }), lifecycle = item({ ...collected, http }, 'lifecycle');
    return { dates: [lifecycleDates.created !== null, lifecycleDates.expires !== null], signals: timing(lookupSummary),
      review: [lifecycle.label, lifecycle.state, /\bdays\b/u.test(lifecycle.detail)] };
  };
  const timed = ['Lifecycle date observed', 'review', true], untimed = ['Lifecycle timing unavailable', 'unavailable', false];
  const supported = { dates: [true, true], signals: [true, true], review: timed }, withheld = { dates: [false, false], signals: [false, false], review: untimed };
  const review = async (...input: Parameters<typeof collect>) => { const collected = await collect(...input); return read(collected.http, collected); };

  for (const id of ['rdap', 'whois'] as const) {
    // An intact date in a partial answer keeps its timing, also where the publications were left out.
    const intact = await collect(id);
    assert.deepEqual(read(intact.http, intact), supported, id);
    const { rdap: _rdap, whois: _whois, ...compact } = intact.http;
    assert.deepEqual(read(compact as Capture['http'], intact), supported, id);
    const decisionOnly = { ...intact.http, rdap: { parsed: {} }, whois: { parsed: null }, diagnostics: { ...intact.http.diagnostics, [id]: { status: id === 'rdap' ? 'success' : 'complete' } } };
    assert.deepEqual(read(decisionOnly as Capture['http'], intact), supported, id);

    for (const limit of [{ complete: false }, { truncated: true }]) for (const other of ['unavailable', 'undated'] as const) {
      const label = JSON.stringify([id, limit, other]);
      assert.deepEqual(await review(id, ({ diagnostics }) => { Object.assign(diagnostics[id], limit); }, other), withheld, label);
      assert.deepEqual(await review(id, (_, source) => { Object.assign(source, limit); }, other), withheld, label);
      // A compact result can mark its source as incomplete too, and then its decision has no other support.
      const limited = { ...compact, diagnostics: { ...intact.http.diagnostics, [id]: { ...intact.http.diagnostics[id] as Row, ...limit } } };
      assert.deepEqual(read(limited as Capture['http'], intact), withheld, label);
    }
    // With no publication left to read, a decision is still no better than the source that it names.
    for (const status of ['error', 'unsupported', 'partial']) {
      const unread = parseLookupHttpResponse({ ...intact.http, rdap: { parsed: null }, whois: { parsed: null }, diagnostics: { ...intact.http.diagnostics, [id]: { status } } });
      assert.ok(unread.ok);
      assert.deepEqual(read(unread.value, intact), withheld, `${id} ${status}`);
    }
    const [complete, clock] = id === 'rdap' ? ['success', 'fetchedAt'] as const : ['complete', 'queriedAt'] as const;
    const undatedSource = { ...decisionOnly, diagnostics: { ...decisionOnly.diagnostics, [id]: { status: complete, [clock]: 'invalid' } } };
    assert.deepEqual(read(undatedSource as Capture['http'], intact), withheld, id);
    // The same holds for a caller that has no lifecycle view. Without a recorded failure, its decision stands.
    const summary = (diagnostics: object) => timing(buildLookupSummaryModel({ availability: { source: id, domainAgeDays: 2405, expiresInDays: 8 }, diagnostics }));
    assert.deepEqual([summary({}), summary({ [id]: { status: complete } })], [[true, true], [true, true]], id);
    for (const diagnostic of [{ status: 'error' }, { status: 'partial' }, { status: complete, complete: false }]) {
      assert.deepEqual(summary({ [id]: diagnostic }), [false, false], JSON.stringify([id, diagnostic]));
    }
    // A limit on one date leaves the other one usable.
    for (const [field, expected] of [['createdDate', { dates: [false, true], signals: [false, true], review: timed }], ['expiryDate', { dates: [true, false], signals: [true, false], review: untimed }]] as const) {
      assert.deepEqual(await review(id, (_lookup, _source, parsed) => { parsed[`${field}Truncated`] = true; }), expected, `${id} ${field}`);
    }
  }
  // A complete publication that states no expiry date is still reported as such, and one that is marked incomplete is not.
  const unpublished = ['Expiry date not published', 'observed', false];
  const undated = (limit: Row) => review('rdap', ({ availability, diagnostics }, _, parsed) => {
    Object.assign(availability, Object.fromEntries(DATE_KEYS.map(key => [key, null])), { domainAgeDays: null, expiresInDays: null });
    removeDates(parsed);
    Object.assign(diagnostics.rdap, { status: 'success' }, limit);
  });
  assert.deepEqual((await undated({})).review, unpublished);
  assert.deepEqual((await undated({ complete: false })).review, untimed);
  // A date for another domain is not a withheld date for this one, even where the decision repeats it.
  assert.deepEqual((await review('rdap', (_lookup, _source, parsed) => { parsed.domain = 'other.example'; }, 'undated')).review, unpublished);

  // A withheld expiry date changes neither an observed transition nor what a complete source says about transfers.
  const limitedExpiry = (lifecycle: Row) => collect('rdap', ({ diagnostics, registryInsights }, _, parsed) => {
    parsed.expiryDateTruncated = true;
    Object.assign(diagnostics.rdap, { status: 'success' });
    Object.assign(registryInsights.lifecycle as Row, lifecycle);
  });
  const redemption = item(await limitedExpiry({ stage: 'redemption', label: 'Redemption period', rawStatuses: ['redemption period'] }), 'lifecycle');
  assert.deepEqual([redemption.label, redemption.state], ['Redemption period', 'review']);
  const unlocked = await limitedExpiry({ stage: 'unknown', rawStatuses: [], locks: {} });
  assert.deepEqual([item(unlocked, 'lifecycle').label, item(unlocked, 'transfer').label], ['Lifecycle timing unavailable', 'No interpreted lock status observed']);
});

test('compact and decision-only results keep the dates their decision repeats', async t => {
  const collected = await capture(t, { rdap: DOMAIN, whois: DOMAIN });
  const compact = parseCompactLookupHttpResponse(createLookupHttpResponse(DOMAIN, query, await collected.collectCompact()), DOMAIN);
  assert.ok(compact.ok);
  assert.equal('rdap' in compact.value || 'whois' in compact.value, false);
  const { saved, registrationCreation } = normalizeBulkScanResult(compact.value, { mode: 'deep', targetDomain: DOMAIN, profile: null, candidate: null });
  assert.deepEqual([saved.createdDate, saved.expiryDate], ['2001-01-01T00:00:00.000Z', '2026-08-20T00:00:00.000Z']);
  assert.deepEqual(registrationCreation, { createdAt: '2001-01-01T00:00:00.000Z', source: 'Registry RDAP' });

  // The publication was not retained, so there is nothing to contradict the source that the decision names.
  const decisionOnly = { ...collected.http, rdap: { fetchedAt: NOW, parsed: {} }, whois: { parsed: null } };
  assert.deepEqual(selectRegistrationCreation(lookupRegistrationCreatedObservations(decisionOnly)), { createdAt: '2001-01-01T00:00:00.000Z', source: 'Registry RDAP' });
  // A compact result leaves out the RDAP publication, but can still carry WHOIS dates. They do not replace the RDAP decision's.
  // A full result that holds an RDAP answer without a date does give way to the date that WHOIS published.
  const { rdap: _, ...withoutRdap } = collected.http;
  for (const [lookup, dates] of [[withoutRdap, ['2001', '2026']], [{ ...collected.http, rdap: { fetchedAt: NOW, parsed: {} } }, ['2020', '2031']]] as const) {
    assert.deepEqual((['createdDate', 'expiryDate'] as const).map(field => eligibleLookupDate(lookup, field)?.value?.slice(0, 4)), dates);
    assert.equal(selectRegistrationCreation(lookupRegistrationCreatedObservations(lookup))?.createdAt.slice(0, 4), dates[0]);
  }
  // A retained publication without a name is different, even when the decision repeats the same date.
  const unnamed = { ...collected.http, rdap: { fetchedAt: NOW, parsed: { ...collected.http.rdap.parsed as Row, domain: null } }, whois: { parsed: null } };
  assert.equal(selectRegistrationCreation(lookupRegistrationCreatedObservations(unnamed)), null);
});
