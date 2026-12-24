import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLookupDnsRehearsalEvidence } from '../frontend/src/lib/analysis/lookup-route-projections.ts';
import type { LookupHttpResponse, LookupViewModel } from '../frontend/src/lib/analysis/lookup-response.ts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { lookupTlsPublicKeyObservation } from '../packages/evidence/lookup-tls-observation.mts';
import { projectDnsChangeObservation } from '../packages/investigation/dns-change-verification.mts';
import { assessDnsMigration, readDnsMigrationPlan, type MigrationDomainEvidence, type MigrationSubject } from '../packages/investigation/dns-migration-assurance.mts';
import { dnsChangeGaps, dnsChangePlan, dnsChangeMxRecheck, dnsChangeRecheck, INTENDED_MX, NEW_NS, OLD_NS, PLAN_AT, RECHECK_AT, RECHECK_DS } from './dns-change-verification-fixture.mts';

const REVIEW_AT = '2026-08-22T00:00:00.000Z';
const ROLLBACK_AT = '2026-08-21T06:00:00.000Z';
const AFTER_ROLLBACK = '2026-08-21T12:00:00.000Z';
const ALPHA = 'alpha.example', BETA = 'beta.example', WWW = 'www.alpha.example';

function planFor(domain: string, overrides: Parameters<typeof dnsChangePlan>[1] = {}, addresses?: unknown) {
  const exported = dnsChangePlan(domain, overrides) as Record<string, unknown> & { analystProposed: Record<string, unknown>; observed: Record<string, unknown> };
  // The builder admits only public addresses; this synthetic export uses documentation addresses.
  if (addresses) exported.analystProposed = { ...exported.analystProposed, criticalAddresses: addresses };
  if (addresses) exported.observed = { ...exported.observed, criticalAddresses: [{ hostname: WWW, addresses: ['198.51.100.20'] }] };
  return readDnsMigrationPlan(JSON.stringify(exported));
}

function observe(body: ReturnType<typeof dnsChangeRecheck>, domain: string, exportedAt = RECHECK_AT, ns = [NEW_NS]) {
  const dns = { ...body.dns, records: { ...body.dns.records, ns } };
  return { ...projectDnsChangeObservation({ domain, availability: { domain, observationHostname: domain, dns }, rdap: body.rdap,
    rdapDiagnostic: body.diagnostics.rdap, exportedAt })!, sourceLabel: `Saved Lookup ${exportedAt}` };
}

const subject = (hostname: string, role: MigrationSubject['role'] = 'domain', parent = hostname): MigrationSubject => ({
  hostname, role, parent, register: { classification: 'authored_official', provenance: ['Brand Profile official domain'] } });
const desired = (nameservers: string[] = [NEW_NS]): MigrationDomainEvidence['desired'] => ({ configured: true, nameservers, tlsSpkiSha256: null, updatedAt: PLAN_AT,
  rows: [{ field: 'nameservers', state: 'drift', desired: nameservers, observed: [OLD_NS], source: 'Retained Brand posture observation', observedAt: PLAN_AT }] });

test('a multi-domain cutover groups by exact subject and names the one unverified dependency that blocks progress', () => {
  const alphaPlan = planFor(ALPHA, { proposedMx: INTENDED_MX }, [{ hostname: WWW, addresses: ['192.0.2.20', '2001:db8::20'] }]);
  const alphaLater = observe(dnsChangeMxRecheck(ALPHA) as unknown as ReturnType<typeof dnsChangeRecheck>, ALPHA);
  const gaps = dnsChangeGaps(BETA);
  const betaPlan = readDnsMigrationPlan(JSON.stringify(gaps.plan));
  const betaLater = { ...projectDnsChangeObservation({ domain: BETA, availability: { domain: BETA, observationHostname: BETA, dns: { ...gaps.later.dns, records: { ns: [NEW_NS, gaps.unsampled] } } },
    rdap: gaps.later.rdap, rdapDiagnostic: gaps.later.diagnostics.rdap, exportedAt: RECHECK_AT })!, sourceLabel: 'Saved Lookup beta' };
  const result = assessDnsMigration({
    generatedAt: REVIEW_AT,
    subjects: [subject(BETA), subject(WWW, 'service_hostname', ALPHA), subject(ALPHA)],
    domains: [
      { domain: ALPHA, plan: alphaPlan, desired: desired(), later: [alphaLater], rollbackClaimedAt: null },
      { domain: BETA, plan: betaPlan, desired: desired([NEW_NS]), later: [betaLater], rollbackClaimedAt: null },
    ],
    services: [{ hostname: WWW, exportedAt: RECHECK_AT, observedAt: RECHECK_AT, a: ['192.0.2.20'], aaaa: ['2001:db8::20'], sourceLabel: 'Saved Lookup www' }],
  });
  assert.deepEqual(result.subjects.map(item => [item.hostname, item.state, item.prerequisite]), [
    [ALPHA, 'supplied_observations_match', null],
    [BETA, 'blocked', 'dependency_unverified'],
    [WWW, 'supplied_observations_match', null],
  ]);
  assert.deepEqual(result.progress, { state: 'blocked', subject: BETA, prerequisite: 'dependency_unverified' });
  const alpha = result.subjects[0]!;
  assert.deepEqual([...new Set(alpha.intended.map(check => check.dependency))], ['delegation', 'dnssec', 'mail']);
  assert.ok(alpha.intended.filter(check => check.required).every(check => check.state === 'matches'));
  assert.ok(alpha.intended.every(check => check.source && (check.observedAt === null || check.observedAt === RECHECK_AT)));
  assert.equal(alpha.knownBefore.planConsistency, 'matches');
  assert.equal(alpha.rollback, null);
  const unsampled = result.subjects[1]!.intended.find(check => check.source.includes(gaps.unsampled));
  assert.equal(unsampled?.state, 'not_verified');
  // Parent evidence is reported as not verified, never as equality.
  assert.ok(result.subjects[1]!.intended.some(check => check.source === 'Direct parent referral' && check.state === 'not_verified' && !check.required));
});

test('missing prerequisites stop progress in order, and a supposed rollback needs a later observation against retained before values', () => {
  const plan = planFor(ALPHA);
  const base = { domain: ALPHA, plan, desired: desired(), later: [] as MigrationDomainEvidence['later'], rollbackClaimedAt: null as string | null };
  const run = (domain: MigrationDomainEvidence, subjects = [subject(ALPHA)]) => assessDnsMigration({ generatedAt: REVIEW_AT, subjects, domains: [domain], services: [] });
  assert.equal(run({ ...base, plan: null }).subjects[0]?.prerequisite, 'rehearsal_plan_missing');
  assert.equal(run({ ...base, plan: { ...plan, baselineComplete: false } }).subjects[0]?.prerequisite, 'rehearsal_baseline_incomplete');
  assert.equal(run(base).subjects[0]?.prerequisite, 'later_observation_needed');
  const early = observe(dnsChangeRecheck(ALPHA), ALPHA, PLAN_AT);
  assert.equal(run({ ...base, later: [early] }).subjects[0]?.prerequisite, 'later_observation_needed');
  const service = run({ ...base }, [subject(ALPHA), subject(WWW, 'service_hostname', ALPHA)]).subjects[1]!;
  assert.equal(service.prerequisite, 'intended_addresses_not_planned');

  // The cutover was observed; a rollback is then claimed. The earlier cutover observation is not rollback evidence.
  const cutover = observe(dnsChangeRecheck(ALPHA), ALPHA);
  const claimed = run({ ...base, later: [cutover], rollbackClaimedAt: ROLLBACK_AT }).subjects[0]!;
  assert.equal(claimed.rollback?.checks.length, 0);
  assert.match(claimed.rollback?.detail ?? '', /after the claimed rollback/u);
  const reverted = dnsChangeRecheck(ALPHA);
  reverted.rdap.parsed.nameservers = [OLD_NS];
  reverted.dns.delegation.authorities = [{ nameserver: OLD_NS, state: 'success', nameservers: [OLD_NS], attempts: [{ state: 'success', nameservers: [OLD_NS] }] }];
  for (const target of [reverted.diagnostics.rdap, reverted.dns, reverted.dns.delegation]) Object.assign(target, target === reverted.diagnostics.rdap ? { fetchedAt: AFTER_ROLLBACK } : { observedAt: AFTER_ROLLBACK });
  const rolledBack = run({ ...base, later: [cutover, observe(reverted, ALPHA, AFTER_ROLLBACK, [OLD_NS])], rollbackClaimedAt: ROLLBACK_AT }).subjects[0]!;
  assert.ok(rolledBack.rollback!.checks.filter(check => check.required && check.record === 'NS').every(check => check.state === 'matches'));
  // Intended-state checks use the latest eligible measurement and are reported separately from the rollback.
  assert.equal(rolledBack.intended.find(check => check.source === 'Registry RDAP publication')?.state, 'differs');
  // A re-export of the cutover file with a newer file time is still measured before the claim.
  const reExport = { ...cutover, exportedAt: REVIEW_AT, sourceLabel: 'Re-exported cutover' };
  assert.equal(run({ ...base, later: [reExport], rollbackClaimedAt: ROLLBACK_AT }).subjects[0]!.rollback?.checks.length, 0);
  assert.throws(() => run(base, [subject(ALPHA), subject('www.other.example', 'service_hostname', 'other.example')]), /belong to a selected domain/u);
});

test('service and rollback evidence is chosen by source measurement, never by a newer file, and tied disagreements establish nothing', () => {
  const plan = planFor(ALPHA, {}, [{ hostname: WWW, addresses: ['192.0.2.20'] }]);
  const domain = { domain: ALPHA, plan, desired: desired(), later: [observe(dnsChangeRecheck(ALPHA), ALPHA)], rollbackClaimedAt: ROLLBACK_AT };
  const service = (observedAt: string | null, a: string[] | null, exportedAt = REVIEW_AT, label = 'www') => ({ hostname: WWW, exportedAt, observedAt, a, aaaa: [], sourceLabel: label });
  const run = (services: Parameters<typeof assessDnsMigration>[0]['services']) => assessDnsMigration({ generatedAt: REVIEW_AT,
    subjects: [subject(ALPHA), subject(WWW, 'service_hostname', ALPHA)], domains: [domain], services }).subjects[1]!;
  // Measured at rehearsal time, undated, or after the review: re-exported later, still ineligible.
  for (const stale of [service(PLAN_AT, ['192.0.2.20']), service(null, ['192.0.2.20']), service('2026-08-23T00:00:00.000Z', ['192.0.2.20'])]) {
    const result = run([stale]);
    assert.equal(result.prerequisite, 'later_observation_needed');
    assert.equal(result.ineligibleObservations, 1);
  }
  // Measured after its own saved file time: a declared measurement cannot postdate its file.
  assert.equal(run([service(RECHECK_AT, ['192.0.2.20'], PLAN_AT)]).prerequisite, 'later_observation_needed');
  assert.equal(run([service(RECHECK_AT, ['192.0.2.20'])]).state, 'supplied_observations_match');
  const tied = run([service(RECHECK_AT, ['192.0.2.20'], REVIEW_AT, 'one'), service(RECHECK_AT, ['192.0.2.99'], REVIEW_AT, 'two')]);
  assert.equal(tied.prerequisite, 'conflicting_observations');
  // A sample measured before the claimed rollback does not verify it, even when the file is newer.
  const preRollback = run([service(RECHECK_AT, ['198.51.100.20'])]);
  assert.equal(preRollback.rollback?.checks[0]?.state, 'observation_needed');
  const afterRollback = run([service(RECHECK_AT, ['192.0.2.20']), service(AFTER_ROLLBACK, ['198.51.100.20'])]);
  assert.equal(afterRollback.rollback?.checks[0]?.state, 'matches');
  assert.equal(afterRollback.intended[0]?.state, 'differs', 'the intended check also uses the latest eligible measurement');
  // Before-change values are labelled as retained in the rehearsal, not measured at its time.
  const known = assessDnsMigration({ generatedAt: REVIEW_AT, subjects: [subject(ALPHA)], domains: [domain], services: [] }).subjects[0]!.knownBefore.values[0]!;
  assert.match(known.source, /original capture time not carried/u);
  assert.equal(known.retainedInRehearsalAt, PLAN_AT);
});

test('a replacement key is verified only from a complete exact-host TLS public-key observation, separately from the retained previous key', () => {
  const NEW_KEY = 'b'.repeat(64), OLD_KEY = 'c'.repeat(64);
  const plan = planFor(ALPHA, { certificateKeyChange: 'rotate', proposedTlsSpkiSha256: NEW_KEY, currentTlsSpkiSha256: OLD_KEY, certificateReplacementReady: true });
  assert.deepEqual(plan.certificate, { change: 'rotate', replacementReady: true, beforeSpkiSha256: OLD_KEY, plannedSpkiSha256: NEW_KEY });
  const later = [observe(dnsChangeRecheck(ALPHA), ALPHA)];
  const tls = (spkiSha256: string | null, hostname = ALPHA, observedAt = RECHECK_AT) => ({ hostname, observedAt, exportedAt: REVIEW_AT, spkiSha256, sourceLabel: 'Saved Lookup' });
  const check = (observations: { hostname: string; observedAt: string; exportedAt: string; spkiSha256: string | null; sourceLabel: string }[], rollbackClaimedAt: string | null = null) =>
    assessDnsMigration({ generatedAt: REVIEW_AT, subjects: [subject(ALPHA)], domains: [{ domain: ALPHA, plan, desired: desired(), later, tls: observations, rollbackClaimedAt }], services: [] }).subjects[0]!;
  const certificate = (subjectResult: ReturnType<typeof check>) => subjectResult.intended.find(item => item.dependency === 'certificate')!;
  assert.equal(certificate(check([tls(NEW_KEY)])).state, 'matches');
  assert.equal(certificate(check([tls(OLD_KEY)])).state, 'differs');
  assert.equal(certificate(check([tls(null)])).state, 'not_verified');
  assert.equal(certificate(check([tls(NEW_KEY, 'www.alpha.example')])).state, 'observation_needed');
  assert.equal(certificate(check([tls(NEW_KEY, ALPHA, PLAN_AT)])).state, 'observation_needed');
  const rolled = check([tls(NEW_KEY), tls(OLD_KEY, ALPHA, AFTER_ROLLBACK)], ROLLBACK_AT);
  assert.equal(rolled.rollback?.checks.find(item => item.dependency === 'certificate')?.state, 'matches');
  assert.equal(certificate(rolled).state, 'differs', 'the latest eligible key is the previous one, so the intended key is not shown as current');
});

async function savedObservation(registryAt: string, resolverAt: string, nameserver = NEW_NS, host = ALPHA) {
  const later = dnsChangeRecheck(ALPHA);
  later.diagnostics.rdap.fetchedAt = registryAt;
  later.dns.observedAt = resolverAt;
  later.dns.records.ns = [nameserver];
  const text = serializeCliLookupDocument(buildCliLookupDocument(host, { type: 'domain', inputHostname: host, registrableDomain: ALPHA, isSubdomain: host !== ALPHA, value: ALPHA },
    { diagnostics: later.diagnostics, rdap: later.rdap, availability: { domain: ALPHA, observationHostname: host, dns: later.dns, applicable: true, state: 'registered', confidence: 'high' } },
    REVIEW_AT, 'deep'));
  const read = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([text]), includeMx: true, includeMigrationContext: true });
  assert.ok(read.kind === 'dns_change' && read.result.observation && 'mx' in read.result.observation);
  return { ...read.result.observation, sourceLabel: 'Selected Lookup' };
}

function reviewDomain(later: MigrationDomainEvidence['later'], options: Partial<MigrationDomainEvidence> = {}) {
  return assessDnsMigration({ generatedAt: REVIEW_AT, subjects: [subject(ALPHA)], domains: [
    { domain: ALPHA, plan: planFor(ALPHA), desired: desired(), later, rollbackClaimedAt: null, ...options },
  ], services: [] }).subjects[0]!;
}

test('rollback checks distinguish an explicitly empty DS or MX baseline from missing evidence', () => {
  const sample = (at: string, empty: boolean) => {
    const data = empty ? dnsChangeMxRecheck(ALPHA, []) : dnsChangeMxRecheck(ALPHA);
    if (empty) Object.assign(data.rdap.parsed, { delegationSigned: false, dsData: [] });
    data.diagnostics.rdap.fetchedAt = data.dns.observedAt = data.dns.delegation.observedAt = at;
    return observe(data as unknown as ReturnType<typeof dnsChangeRecheck>, ALPHA, at);
  };
  const before = sample('2026-08-19T00:00:00Z', true);
  const plan = (observation?: typeof before) => dnsChangePlan(ALPHA, {
    dnssecChange: 'enable', currentDs: [], proposedMx: INTENDED_MX, currentMx: [],
  }, observation);
  const check = (document: ReturnType<typeof plan>, later: typeof before) => {
    const result = reviewDomain([later], {
      plan: readDnsMigrationPlan(JSON.stringify(document)), rollbackClaimedAt: ROLLBACK_AT,
    });
    return result.rollback!.checks.filter(row => row.required && row.record !== 'NS').map(row => [row.record, row.state]);
  };
  const empty = sample(AFTER_ROLLBACK, true), present = sample(AFTER_ROLLBACK, false);
  const unknown = [['DS', 'not_verified'], ['MX', 'not_verified']];
  assert.deepEqual(check(plan(), empty), unknown);
  const incomplete = plan();
  assert.deepEqual(check({ ...incomplete, observed: { ...incomplete.observed, complete: false } }, present), unknown);
  for (const field of ['dsEmptyAt', 'mxNoDataAt']) {
    const invalid = { ...incomplete, observed: { ...incomplete.observed, [field]: AFTER_ROLLBACK } };
    assert.throws(() => readDnsMigrationPlan(JSON.stringify(invalid)), /empty DNS answer/u);
  }
  assert.deepEqual(check(plan(empty), empty), unknown, 'a later measurement cannot qualify the baseline');
  assert.deepEqual(check(plan(before), empty), [['DS', 'matches'], ['MX', 'matches']]);
  assert.deepEqual(check(plan(before), present), [['DS', 'differs'], ['MX', 'differs']]);
  assert.deepEqual(check(plan(before), { ...empty, registryDs: { ...empty.registryDs, complete: false },
    mx: { ...empty.mx, outcome: 'name_not_found' } }), unknown);
  assert.deepEqual(check(plan({ ...before, registryDs: { ...before.registryDs, complete: false },
    mx: { ...before.mx, hostname: WWW } }), empty), unknown);
  assert.match(reviewDomain([empty, present], { plan: readDnsMigrationPlan(JSON.stringify(plan(before))), rollbackClaimedAt: ROLLBACK_AT })
    .rollback!.detail, /measured at the same time disagree/u);

  // The retained values show a measured empty answer with its own time, apart from the rehearsal time. Anything else stays unmeasured.
  const known = (observation: typeof before | undefined, field: string) => {
    const document = readDnsMigrationPlan(JSON.stringify(plan(observation)));
    const row = reviewDomain([], { plan: document }).knownBefore.values.find(item => item.field === field)!;
    assert.deepEqual([row.values, row.retainedInRehearsalAt], [[], PLAN_AT]);
    return row;
  };
  const unmeasured = /original capture time not carried/u;
  for (const [field, label] of [['DS', /unsigned delegation/u], ['MX', /no MX data/u]] as const) {
    const measured = known(before, field);
    assert.match(measured.emptyLabel, label);
    assert.match(measured.source, /measured 2026-08-19T00:00:00/u);
    assert.doesNotMatch(measured.source, unmeasured);
    for (const observation of [undefined, empty, { ...before, registryDs: { ...before.registryDs, complete: false }, mx: { ...before.mx, hostname: WWW } }]) {
      const unknownBefore = known(observation, field);
      assert.equal(unknownBefore.emptyLabel, 'none retained');
      assert.match(unknownBefore.source, unmeasured);
    }
  }
  // One measured empty answer does not vouch for the other record type.
  const mxOnly = { ...before, registryDs: { ...before.registryDs, complete: false } };
  assert.match(known(mxOnly, 'DS').source, unmeasured);
  assert.doesNotMatch(known(mxOnly, 'MX').source, unmeasured);

  // With DNSSEC unchanged, an unsigned domain has no DS rollback to check. The later answer is not read, so it is not called missing.
  const unchanged = (currentDs: (typeof RECHECK_DS)[], observation: typeof before) => readDnsMigrationPlan(JSON.stringify(
    dnsChangePlan(ALPHA, { dnssecChange: 'unchanged', proposedDs: '', currentDs }, observation)));
  const unsigned = unchanged([], before);
  assert.ok(unsigned.dsEmptyAt);
  for (const later of [[empty], [present], [empty, present]]) {
    const { rollback, intended } = reviewDomain(later, { plan: unsigned, rollbackClaimedAt: ROLLBACK_AT });
    assert.equal(rollback!.detail, '');
    for (const checks of [intended, rollback!.checks]) {
      assert.deepEqual(checks.filter(row => row.record === 'DS').map(row => [row.state, row.required, row.intended, row.observed, row.detail]),
        [['not_planned', false, null, null, '']]);
    }
  }
  // A signed baseline is still restored and compared even when the change left DNSSEC alone.
  const signed = unchanged([RECHECK_DS], sample('2026-08-19T00:00:00Z', false));
  for (const [later, state] of [[present, 'matches'], [empty, 'differs']] as const) {
    const row = reviewDomain([later], { plan: signed, rollbackClaimedAt: ROLLBACK_AT }).rollback!.checks.find(item => item.record === 'DS')!;
    assert.deepEqual([row.state, row.required], [state, true]);
  }
});

function afterRollback(ns = [NEW_NS]) {
  const later = dnsChangeRecheck(ALPHA);
  later.dns.observedAt = later.dns.delegation.observedAt = later.diagnostics.rdap.fetchedAt = AFTER_ROLLBACK;
  return observe(later, ALPHA, AFTER_ROLLBACK, ns);
}

test('the apex address plan needs exact evidence and an unselected service keeps the review blocked', () => {
  const apex = { hostname: ALPHA, addresses: ['192.0.2.20'] };
  const old = ['192.0.2.10'];
  const planned = planFor(ALPHA, {}, [apex]);
  const run = (a: string[] | null, plan = planned, hostname = ALPHA) => {
    const later = afterRollback();
    return assessDnsMigration({
      generatedAt: REVIEW_AT, subjects: [subject(ALPHA)],
      domains: [{ domain: ALPHA, plan, desired: desired(), later: [later], rollbackClaimedAt: ROLLBACK_AT }],
      services: a ? [{ hostname, a, aaaa: [], sourceLabel: 'Lookup', observedAt: AFTER_ROLLBACK, exportedAt: REVIEW_AT }] : [],
    }).subjects[0]!;
  };
  assert.equal(run(old).prerequisite, 'dependency_differs');
  assert.equal(run(null).prerequisite, 'dependency_unverified');
  assert.equal(run(apex.addresses, planned, WWW).prerequisite, 'dependency_unverified');
  const restored = run(old, { ...planned, beforeCriticalAddresses: [{ hostname: ALPHA, addresses: old }] });
  assert.equal(restored.rollback!.checks.find(row => row.record === 'A and AAAA')?.state, 'matches');
  assert.equal(run(apex.addresses).state, 'supplied_observations_match');
  const omitted = run(apex.addresses, planFor(ALPHA, {}, [apex, { ...apex, hostname: WWW }]));
  assert.equal(omitted.prerequisite, 'planned_host_not_selected');
  assert.deepEqual(omitted.unselectedHosts, [WWW]);
});

test('rollback compares each nameserver source with its own previous set', () => {
  const recursive = [NEW_NS, 'ns-other.example'];
  const plan = planFor(ALPHA, { currentNameservers: recursive, registryNameservers: [NEW_NS] });
  for (const ns of [recursive, [NEW_NS]]) {
    const { rollback, intended } = reviewDomain([afterRollback(ns)], { plan, rollbackClaimedAt: ROLLBACK_AT });
    const rows = rollback!.checks.filter(row => row.record === 'NS');
    const resolver = rows.find(row => row.source === 'Recursive resolver')!;
    assert.deepEqual(resolver.intended, recursive);
    assert.equal(resolver.state, ns.length === 2 ? 'matches' : 'differs');
    assert.equal(rows.find(row => row.source === 'Registry RDAP publication')?.state, 'matches');
    const direct = rows.find(row => row.source.includes(NEW_NS))!;
    assert.equal(direct.state, 'not_verified');
    assert.equal(direct.intended, null);
    assert.equal(intended.find(row => row.source === 'Recursive resolver')?.state, ns.length === 2 ? 'differs' : 'matches');
  }
});

test('a shortened nameserver baseline cannot establish either a rollback match or a difference', () => {
  const before = Array.from({ length: 9 }, (_, i) => `ns${i}.example`);
  const plan = planFor(ALPHA, { currentNameservers: before, registryNameservers: before });
  const result = reviewDomain([afterRollback(before.slice(0, 8))], {
    plan, rollbackClaimedAt: ROLLBACK_AT,
  });
  const rows = result.rollback!.checks.filter(row => row.record === 'NS' && row.required);
  assert.ok(rows.length >= 2);
  assert.ok(rows.every(row => row.state === 'not_verified' && row.intended === null));
});

test('an empty observed address row reads back without treating failed queries as no data', () => {
  for (const hostname of [ALPHA, WWW]) for (const noData of [true, false]) {
    const data = dnsChangeRecheck(ALPHA);
    data.dns.observedAt = data.diagnostics.rdap.fetchedAt = '2026-08-19T00:00:00Z';
    data.dns.complete = noData;
    data.dns.status = noData ? 'success' : 'partial';
    const answer = { status: noData ? 'not_found' : 'error', detail: noData ? 'no_data' : 'timeout', discarded: 0, truncated: false };
    Object.assign(data.dns.records, { a: [], aaaa: [] });
    Object.assign(data.dns.diagnostics, { a: answer, aaaa: answer });
    const availability = { domain: ALPHA, observationHostname: hostname, dns: data.dns };
    const current = buildLookupDnsRehearsalEvidence({ type: 'domain', registrableDomain: ALPHA } as LookupHttpResponse, {
      ...data, availability, dnsEvidence: data.dns, dnsRecords: data.dns.records, rdapParsed: data.rdap.parsed,
      whoisParsed: {}, tlsPublicKey: {},
    } as unknown as LookupViewModel);
    const file = dnsChangePlan(ALPHA, {
      ...current, currentEvidenceComplete: current.evidenceComplete, registryNameservers: [NEW_NS],
      proposedCriticalAddresses: hostname + ' 93.184.216.34',
    }, current.verification);
    const read = () => readDnsMigrationPlan(JSON.stringify(file));
    const plan = read();
    assert.equal(plan.baselineComplete, noData && hostname === ALPHA);
    const subjects = [subject(ALPHA)];
    if (hostname === WWW) subjects.push(subject(WWW, 'service_hostname', ALPHA));
    const review = (a: string[] | null, source = plan) => assessDnsMigration({
      generatedAt: REVIEW_AT, subjects,
      domains: [{ domain: ALPHA, plan: source, desired: desired(), later: [afterRollback()], rollbackClaimedAt: ROLLBACK_AT }],
      services: [{ hostname, a, aaaa: [], observedAt: AFTER_ROLLBACK, exportedAt: REVIEW_AT, sourceLabel: 'Lookup' }],
    }).subjects.find(item => item.hostname === hostname)!.rollback!.checks.find(item => item.record === 'A and AAAA')!;
    assert.equal(review([]).state, noData ? 'matches' : 'not_verified');
    assert.equal(review(['93.184.216.34']).state, noData ? 'differs' : 'not_verified');
    assert.equal(review(null).state, 'not_verified');
    const legacy = { ...file, observed: { ...file.observed, criticalAddresses: [{ hostname, addresses: [] }] } };
    assert.equal(review([], readDnsMigrationPlan(JSON.stringify(legacy))).state, 'not_verified');
    assert.throws(() => readDnsMigrationPlan(JSON.stringify({ ...file, analystProposed: {
      ...file.analystProposed, criticalAddresses: [{ hostname, addresses: [] }],
    } })), /invalid service addresses/u);
  }
});

test('a rehearsal uses registry values only where their publication supports them, and never reads a withheld set as empty', () => {
  type Lookup = Record<'rdap' | 'whois', Record<string, unknown> & { parsed: Record<string, unknown> }> & { diagnostics: Record<'rdap' | 'whois', Record<string, unknown>> };
  const collect = (observedAt: string, alter: (lookup: Lookup) => void) => {
    const data = dnsChangeRecheck(ALPHA);
    data.dns.observedAt = data.diagnostics.rdap.fetchedAt = observedAt;
    const lookup = { ...data, rdap: { parsed: { ...data.rdap.parsed, statuses: ['clientTransferProhibited'] } }, whois: { parsed: {} } };
    alter(lookup as unknown as Lookup);
    return lookup;
  };
  const rehearse = (alter: (lookup: Lookup) => void = () => {}) => {
    const lookup = collect('2026-08-19T00:00:00Z', alter);
    const current = buildLookupDnsRehearsalEvidence({ type: 'domain', registrableDomain: ALPHA } as LookupHttpResponse, {
      ...lookup, availability: { domain: ALPHA, dns: lookup.dns }, dnsEvidence: lookup.dns, dnsRecords: lookup.dns.records,
      rdapParsed: lookup.rdap.parsed, whoisParsed: lookup.whois.parsed, tlsPublicKey: {},
    } as unknown as LookupViewModel);
    const file = dnsChangePlan(ALPHA, { ...current, currentEvidenceComplete: current.evidenceComplete, registrarLockChange: 'enable' }, current.verification);
    const rollback = (alterLater: (lookup: Lookup) => void) => {
      const later = observe(collect(AFTER_ROLLBACK, alterLater) as unknown as ReturnType<typeof dnsChangeRecheck>, ALPHA, AFTER_ROLLBACK);
      const plan = readDnsMigrationPlan(JSON.stringify(file));
      return reviewDomain([later], { plan, rollbackClaimedAt: ROLLBACK_AT }).rollback!.checks.find(row => row.record === 'DS' && row.required)?.state;
    };
    const { complete, ds, registryNameservers } = file.observed;
    return { rollback, dns: [current.currentMx, current.currentCriticalAddresses, current.verification?.recursiveNs, current.verification?.addressSets],
      emptyDs: 'dsEmptyAt' in file.observed, observed: { lock: file.findings.find(item => item.id === 'registrar_lock')?.state, ds: ds.length, registry: registryNameservers.length, complete } };
  };
  const unsigned = ({ rdap }: Lookup) => { Object.assign(rdap.parsed, { dsData: [], delegationSigned: false }); };
  const supported = rehearse();
  assert.deepEqual(supported.observed, { lock: 'ready', ds: 1, registry: 1, complete: true });
  assert.equal(supported.rollback(() => {}), 'matches');
  const withheld = { lock: 'review', ds: 0, registry: 0, complete: false };
  for (const [label, alter] of [
    ['failed', ({ diagnostics }) => { diagnostics.rdap.status = 'error'; }], ['cut short', ({ diagnostics }) => { diagnostics.rdap.truncated = true; }],
    ['incomplete answer', ({ rdap }) => { rdap.complete = false; }], ['HTTP 404', ({ rdap }) => { rdap.upstreamStatus = 404; }],
    ['another domain', ({ rdap }) => { rdap.parsed.domain = 'other.test'; }], ['no domain', ({ rdap }) => { delete rdap.parsed.domain; }],
  ] as readonly (readonly [string, (lookup: Lookup) => void])[]) {
    for (const published of [() => {}, unsigned]) {
      const result = rehearse(lookup => { published(lookup); alter(lookup); });
      assert.deepEqual([result.observed, result.emptyDs], [withheld, false], label);
      // Neither a removed nor a retained DS set matches one that was withheld.
      assert.deepEqual([result.rollback(unsigned), result.rollback(() => {})].map(state => state ?? 'not_verified'), ['not_verified', 'not_verified'], label);
      assert.deepEqual(result.dns, supported.dns, label);
    }
  }
  // An omission withholds only the field it affects.
  for (const [field, expected] of [['statuses', { ...supported.observed, lock: 'review' }], ['dsData', { ...supported.observed, ds: 0, complete: false }],
    ['nameservers', { ...supported.observed, registry: 0, complete: false }]] as const) {
    assert.deepEqual(rehearse(({ rdap }) => { rdap.parsed[`${field}Truncated`] = true; }).observed, expected, field);
  }
  // An unsigned delegation that a complete publication reports is a real empty set.
  const empty = rehearse(unsigned);
  assert.deepEqual([empty.observed, empty.emptyDs, empty.rollback(unsigned)], [{ ...supported.observed, ds: 0 }, true, 'matches']);

  const fromWhois = (parsed: Record<string, unknown>) => rehearse(({ rdap, whois, diagnostics }) => {
    rdap.parsed = {};
    diagnostics.rdap.status = 'error';
    diagnostics.whois.status = 'complete';
    whois.parsed = { domainName: ALPHA, statuses: ['clientTransferProhibited'], chainStatus: 'complete', ...parsed };
  }).observed.lock;
  assert.equal(fromWhois({ registrationStatus: 'registered', notFound: false }), 'ready');
  assert.equal(fromWhois({ registrationStatus: 'not_found', notFound: true }), 'review');
  assert.equal(fromWhois({ registrationStatus: 'inconclusive', notFound: false }), 'review');
});

test('service rollback distinguishes a complete pair of address answers from an incomplete rehearsal', () => {
  const address = '93.184.216.34';
  const proposedCriticalAddresses = `${WWW} ${address}`;
  const sample = (aaaa: string[] | null, retained = [address]) => {
    const data = dnsChangeRecheck(ALPHA);
    data.dns.observedAt = '2026-08-19T00:00:00.000Z';
    Object.assign(data.dns.records, { a: retained, aaaa: aaaa ?? [] });
    Object.assign(data.dns.diagnostics, {
      a: { status: 'success', detail: 'records', discarded: 0, truncated: false },
      aaaa: { status: aaaa ? 'not_found' : 'error', detail: aaaa ? 'no_data' : 'timeout', discarded: 0, truncated: false },
    });
    const availability = { domain: ALPHA, observationHostname: WWW, dns: data.dns };
    const projection = buildLookupDnsRehearsalEvidence({ type: 'domain', registrableDomain: ALPHA } as LookupHttpResponse, {
      ...data, availability, dnsEvidence: data.dns, dnsRecords: data.dns.records, rdapParsed: data.rdap.parsed,
      whoisParsed: {}, tlsPublicKey: {},
    } as unknown as LookupViewModel);
    return dnsChangePlan(ALPHA, {
      ...projection, currentEvidenceComplete: projection.evidenceComplete, proposedCriticalAddresses,
    }, projection.verification);
  };
  const check = (file: ReturnType<typeof sample>, aaaa: string[] = []) => {
    const plan = readDnsMigrationPlan(JSON.stringify(file));
    assert.equal(plan.baselineComplete, false, 'a child Lookup is not an apex baseline');
    const result = assessDnsMigration({
      generatedAt: REVIEW_AT, subjects: [subject(ALPHA), subject(WWW, 'service_hostname', ALPHA)],
      domains: [{ domain: ALPHA, plan, desired: desired(), later: [], rollbackClaimedAt: ROLLBACK_AT }],
      services: [{ hostname: WWW, observedAt: AFTER_ROLLBACK, exportedAt: REVIEW_AT, a: [address], aaaa, sourceLabel: 'Service' }],
    });
    return result.subjects[1]!.rollback!.checks[0]!.state;
  };
  assert.equal(check(sample(null)), 'not_verified');
  assert.equal(check(sample(null), ['2001:db8::20']), 'not_verified');
  assert.equal(check(sample([], [address, '10.0.0.5'])), 'not_verified');
  assert.equal(check(sample([])), 'matches');
  assert.equal(check(sample([]), ['2001:db8::20']), 'differs');
  const legacy = sample([]);
  const oldRow = { hostname: WWW, addresses: [address] };
  assert.equal(check({ ...legacy, observed: { ...legacy.observed, criticalAddresses: [oldRow] } }), 'not_verified');
});

test('each previous mail and delegation signer answer stands on its own source', () => {
  const data = dnsChangeMxRecheck(ALPHA);
  data.dns.observedAt = data.diagnostics.rdap.fetchedAt = '2026-08-19T00:00:00Z';
  const baseline = observe(data as unknown as ReturnType<typeof dnsChangeRecheck>, ALPHA);
  data.dns.observedAt = data.diagnostics.rdap.fetchedAt = AFTER_ROLLBACK;
  const later = observe(data as unknown as ReturnType<typeof dnsChangeRecheck>, ALPHA, AFTER_ROLLBACK);
  for (const incomplete of ['DS', 'MX']) {
    const before = {
      ...baseline,
      registryDs: { ...baseline.registryDs, complete: incomplete !== 'DS' },
      mx: { ...baseline.mx, complete: incomplete !== 'MX' },
    };
    const raw = dnsChangePlan(ALPHA, {
      currentDs: data.rdap.parsed.dsData, currentMx: data.dns.records.mx, proposedMx: INTENDED_MX,
    }, before);
    const plan = readDnsMigrationPlan(JSON.stringify(raw));
    const review = reviewDomain([later], { plan, rollbackClaimedAt: ROLLBACK_AT });
    for (const record of ['DS', 'MX']) {
      const row = review.rollback!.checks.find(item => item.required && item.record === record);
      assert.equal(row?.state, record === incomplete ? 'not_verified' : 'matches');
    }
  }
});

test('a contradictory positive DS set cannot become a verified previous set', () => {
  const data = dnsChangeRecheck(ALPHA);
  data.rdap.parsed.delegationSigned = false;
  data.diagnostics.rdap.fetchedAt = '2026-08-19T00:00:00Z';
  const before = observe(data, ALPHA);
  assert.equal(before.registryDs.complete, false);
  const raw = dnsChangePlan(ALPHA, { currentDs: data.rdap.parsed.dsData }, before);
  const plan = readDnsMigrationPlan(JSON.stringify(raw));
  const later = afterRollback();
  const review = reviewDomain([later], { plan, rollbackClaimedAt: ROLLBACK_AT });
  assert.equal(review.rollback!.checks.find(row => row.record === 'DS' && row.required)?.state, 'not_verified');
});

test('a rollback must follow its rehearsal and be known by review time', () => {
  const earlier = observe(dnsChangeRecheck(ALPHA), ALPHA);
  for (const rollbackClaimedAt of ['bad', '2026-08-19T00:00:00Z', PLAN_AT, '2026-08-22T00:01:00Z']) {
    assert.throws(() => reviewDomain([earlier], { rollbackClaimedAt }), /rollback/u);
  }
  assert.throws(() => reviewDomain([], { plan: null, rollbackClaimedAt: ROLLBACK_AT }), /rollback/u);
  const equal = reviewDomain([earlier], { rollbackClaimedAt: '2026-08-21T02:00:00+02:00' });
  assert.equal(equal.rollback?.claimedAt, RECHECK_AT);
  assert.deepEqual(equal.rollback?.checks, []);
  assert.equal(reviewDomain([], { rollbackClaimedAt: REVIEW_AT }).rollback?.claimedAt, REVIEW_AT);
});

test('an exact service address match needs both families for cutover and rollback', () => {
  const address = '192.0.2.20', v6 = '2001:db8::20';
  for (const ipv4 of [true, false]) {
    const intended = ipv4 ? [address] : [v6];
    const plan = planFor(ALPHA, {}, [{ hostname: WWW, addresses: intended }]);
    const run = (other: string[] | null) => {
      const service = { hostname: WWW, exportedAt: REVIEW_AT, observedAt: AFTER_ROLLBACK,
        a: ipv4 ? intended : other, aaaa: ipv4 ? other : intended, sourceLabel: 'Service' };
      const report = assessDnsMigration({ generatedAt: REVIEW_AT,
        subjects: [subject(ALPHA), subject(WWW, 'service_hostname', ALPHA)],
        domains: [{ domain: ALPHA, plan: { ...plan, beforeCriticalAddresses: plan.plannedCriticalAddresses },
          desired: desired(), later: [], rollbackClaimedAt: ROLLBACK_AT }], services: [service] });
      const row = report.subjects[1]!;
      return [row.intended[0]!.state, row.rollback!.checks[0]!.state];
    };
    assert.deepEqual(run([ipv4 ? v6 : address]), ['differs', 'differs']);
    assert.deepEqual(run(null), ['not_verified', 'not_verified']);
    assert.deepEqual(run([]), ['matches', 'matches']);
  }
});

test('the saved Lookup worker distinguishes family NODATA from unknown and name-wide negatives', async () => {
  for (const [detail, truncated] of [['no_data', false], ['no_data', true], ['name_not_found', false], ['empty_answer', false], [null, false]] as const) {
    const body = dnsChangeRecheck(ALPHA);
    Object.assign(body.dns.records, { a: ['192.0.2.20'], aaaa: [] });
    Object.assign(body.dns.diagnostics, {
      a: { status: 'success', detail: 'records', discarded: 0, truncated: false },
      aaaa: { status: 'not_found', detail, discarded: 0, truncated },
    });
    const text = serializeCliLookupDocument(buildCliLookupDocument(WWW, {
      type: 'domain', inputHostname: WWW, registrableDomain: ALPHA, isSubdomain: true, value: ALPHA,
    }, { diagnostics: body.diagnostics, rdap: body.rdap, availability: { domain: ALPHA, observationHostname: WWW,
      dns: body.dns, applicable: true, state: 'registered', confidence: 'high' } }, REVIEW_AT, 'deep'));
    const read = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([text]), includeMx: true, includeMigrationContext: true });
    assert.ok(read.kind === 'dns_change' && read.result.serviceAddresses);
    assert.deepEqual(read.result.serviceAddresses.a, ['192.0.2.20']);
    assert.deepEqual(read.result.serviceAddresses.aaaa, detail === 'no_data' && !truncated ? [] : null);
  }
});

test('every selected Lookup participates, even when the newest disagreement is seventh or last', async () => {
  const match = await savedObservation(RECHECK_AT, RECHECK_AT);
  const newer = await savedObservation(AFTER_ROLLBACK, AFTER_ROLLBACK, OLD_NS);
  for (const count of [7, 24]) {
    const files = [...Array.from({ length: count - 1 }, () => match), newer];
    for (const order of [files, [...files].reverse()]) {
      const result = reviewDomain(order);
      assert.equal(result.observationsSupplied, count);
      assert.equal(result.ineligibleObservations, 0);
      assert.equal(result.prerequisite, 'dependency_differs');
    }
  }
  assert.throws(() => reviewDomain(Array.from({ length: 25 }, () => match)), /24/u);
});

test('a newer registry measurement cannot hide later recursive drift, including after a claimed rollback', async () => {
  const newerRegistry = await savedObservation('2026-08-21T15:00:00.000Z', AFTER_ROLLBACK);
  const newerResolver = await savedObservation('2026-08-21T13:00:00.000Z', '2026-08-21T14:00:00.000Z', OLD_NS);
  for (const order of [[newerRegistry, newerResolver], [newerResolver, newerRegistry]]) {
    const result = reviewDomain(order, { rollbackClaimedAt: ROLLBACK_AT });
    assert.equal(result.prerequisite, 'dependency_differs');
    for (const checks of [result.intended, result.rollback!.checks]) {
      assert.equal(checks.find(row => row.source === 'Registry RDAP publication')?.observedAt, newerRegistry.registryNs.observedAt);
      const resolver = checks.find(row => row.source === 'Recursive resolver' && row.record === 'NS')!;
      assert.equal(resolver.observedAt, newerResolver.recursiveNs.observedAt);
      assert.equal(resolver.state, checks === result.intended ? 'differs' : 'matches');
    }
  }
  const tied = await savedObservation(RECHECK_AT, AFTER_ROLLBACK, OLD_NS);
  assert.equal(reviewDomain([newerRegistry, tied]).prerequisite, 'conflicting_observations');
});

test('a service Lookup can update the domain registry evidence but not displace its resolver answer', async () => {
  const domain = await savedObservation(RECHECK_AT, RECHECK_AT);
  const service = await savedObservation(AFTER_ROLLBACK, AFTER_ROLLBACK, OLD_NS, WWW);
  for (const order of [[domain, service], [service, domain]]) {
    const result = reviewDomain(order);
    assert.equal(result.prerequisite, null);
    assert.equal(result.intended.find(row => row.source === 'Recursive resolver')?.observedAt, RECHECK_AT);
    assert.equal(result.intended.find(row => row.source === 'Registry RDAP publication')?.observedAt, AFTER_ROLLBACK);
  }
  assert.equal(reviewDomain([service]).prerequisite, 'dependency_unverified');
  const incomplete = { ...domain, recursiveNs: service.recursiveNs };
  assert.equal(reviewDomain([domain, incomplete]).prerequisite, 'dependency_unverified');
});

test('a direct sample supersedes only its own address, within its own file and review time', () => {
  const sample = (address: string, observedAt: string, nameserver: string, exportedAt = REVIEW_AT) => {
    const recheck = dnsChangeRecheck(ALPHA);
    recheck.dns.delegation.observedAt = observedAt;
    Object.assign(recheck.dns.delegation.authorities[0]!.attempts[0]!, { address, nameservers: [nameserver] });
    return observe(recheck, ALPHA, exportedAt);
  };
  const drift = sample('192.0.2.1', RECHECK_AT, OLD_NS);
  const restored = sample('192.0.2.1', AFTER_ROLLBACK, NEW_NS);
  const elsewhere = sample('192.0.2.2', AFTER_ROLLBACK, NEW_NS);
  const impossible = sample('192.0.2.1', AFTER_ROLLBACK, NEW_NS, RECHECK_AT);
  for (const order of [[drift, elsewhere], [elsewhere, drift]]) {
    assert.equal(reviewDomain(order).prerequisite, 'dependency_differs');
    assert.equal(reviewDomain([...order, impossible]).prerequisite, 'dependency_differs');
    assert.equal(reviewDomain([...order, restored]).state, 'supplied_observations_match');
  }
});

test('later service address and certificate contradictions survive the sixth observation in either order', () => {
  const key = 'b'.repeat(64), old = 'c'.repeat(64);
  const plan = planFor(ALPHA, { certificateKeyChange: 'rotate', proposedTlsSpkiSha256: key, currentTlsSpkiSha256: old, certificateReplacementReady: true },
    [{ hostname: WWW, addresses: ['192.0.2.20'] }]);
  const samples = Array.from({ length: 7 }, (_, index) => ({
    observedAt: index === 6 ? AFTER_ROLLBACK : RECHECK_AT, exportedAt: REVIEW_AT, sourceLabel: 'Saved Lookup', changed: index === 6,
  }));
  for (const order of [samples, [...samples].reverse()]) {
    const result = assessDnsMigration({ generatedAt: REVIEW_AT, subjects: [subject(ALPHA), subject(WWW, 'service_hostname', ALPHA)],
      domains: [{ domain: ALPHA, plan, desired: desired(), later: [observe(dnsChangeRecheck(ALPHA), ALPHA)], rollbackClaimedAt: ROLLBACK_AT,
        tls: order.map(item => ({ ...item, hostname: ALPHA, spkiSha256: item.changed ? old : key })) }],
      services: order.map(item => ({ ...item, hostname: WWW, a: [item.changed ? '198.51.100.20' : '192.0.2.20'], aaaa: [] })) });
    for (const row of result.subjects) {
      assert.equal(row.prerequisite, 'dependency_differs');
      assert.equal(row.rollback?.checks.at(-1)?.state, 'matches');
    }
  }
});

test('a matching observation cannot clear a blocked rehearsal or unreadable intent', () => {
  const key = 'b'.repeat(64);
  const later = [observe(dnsChangeRecheck(ALPHA), ALPHA)];
  const tls = [{ hostname: ALPHA, observedAt: RECHECK_AT, exportedAt: REVIEW_AT, sourceLabel: 'Saved Lookup', spkiSha256: key }];
  for (const overrides of [
    { proposedMx: '0 .\n10 mail.alpha.example' },
    { certificateKeyChange: 'rotate', proposedTlsSpkiSha256: key, currentTlsSpkiSha256: key, certificateReplacementReady: true },
    { certificateKeyChange: 'rotate', proposedTlsSpkiSha256: key, certificateReplacementReady: false },
    { zonePrepublished: false },
  ] as const) {
    const raw = dnsChangePlan(ALPHA, overrides);
    assert.ok(raw.findings.some(item => item.state === 'blocked'));
    assert.equal(reviewDomain(later, { plan: readDnsMigrationPlan(JSON.stringify(raw)), tls }).state, 'blocked');
  }
  const raw = dnsChangePlan(ALPHA);
  for (const change of [{ mx: ['?'] }, { certificateKeyChange: 'unknown' }]) {
    const plan = readDnsMigrationPlan(JSON.stringify({ ...raw, analystProposed: { ...raw.analystProposed, ...change } }));
    assert.equal(reviewDomain(later, { plan }).state, 'blocked');
  }
});

test('the plan reader never picks one of two conflicting service address sets for intended or rollback checks', () => {
  const raw = dnsChangePlan(ALPHA);
  const first = { hostname: WWW, addresses: ['192.0.2.20'] };
  const second = { hostname: WWW.toUpperCase() + '.', addresses: ['192.0.2.21'] };
  const addresses = [...first.addresses, ...second.addresses];
  const same = planFor(ALPHA, {}, [{ ...first, addresses }, { ...second, addresses: [...addresses].reverse() }]);
  assert.deepEqual(same.plannedCriticalAddresses, [{ hostname: WWW, addresses }]);
  for (const field of ['observed', 'analystProposed'] as const) {
    for (const criticalAddresses of [[first, second], [second, first]]) {
      const file = { ...raw, [field]: { ...raw[field], criticalAddresses } };
      assert.throws(() => readDnsMigrationPlan(JSON.stringify(file)), /conflicting.*addresses/iu);
    }
  }
});

test('the admitted saved-Lookup file supplies the exact host’s public-key digest, never the leaf fingerprint or partial evidence', async () => {
  const later = dnsChangeRecheck(ALPHA);
  const tls = { status: 'success', observedAt: RECHECK_AT, certificate: { fingerprintSha256: 'd'.repeat(64), publicKey: { fingerprintSha256: 'B'.repeat(64) } } };
  const text = serializeCliLookupDocument(buildCliLookupDocument(ALPHA, { type: 'domain', inputHostname: ALPHA, registrableDomain: ALPHA, isSubdomain: false, value: ALPHA },
    { diagnostics: later.diagnostics, rdap: later.rdap, availability: { domain: ALPHA, observationHostname: ALPHA, dns: later.dns, tls, applicable: true, state: 'registered', confidence: 'high' } },
    REVIEW_AT, 'deep'));
  const read = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([text]), includeMx: true, includeMigrationContext: true });
  assert.equal(read.kind, 'dns_change');
  if (read.kind !== 'dns_change') return;
  assert.deepEqual(read.result.tlsPublicKey, { hostname: ALPHA, observedAt: RECHECK_AT, complete: true, spkiSha256: 'b'.repeat(64), exportedAt: REVIEW_AT });
  const plain = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([text]) });
  assert.equal(plain.kind === 'dns_change' && 'tlsPublicKey' in plain.result, false, 'the projection is only read on request');
  assert.equal(lookupTlsPublicKeyObservation({ domain: ALPHA, tls: { ...tls, status: 'partial' } }, ALPHA).spkiSha256, null);
  assert.equal(lookupTlsPublicKeyObservation({ domain: ALPHA, tls: { ...tls, complete: false } }, ALPHA).spkiSha256, null);
  assert.equal(lookupTlsPublicKeyObservation({ domain: ALPHA, tls: { ...tls, checkedAt: AFTER_ROLLBACK } }, ALPHA).observedAt, null);
  assert.equal(lookupTlsPublicKeyObservation({ domain: ALPHA, observationHostname: WWW, tls }, ALPHA).hostname, WWW);
  for (const extra of [{ sniHost: WWW }, { spkiSha256: 'c'.repeat(64) }]) {
    const key = lookupTlsPublicKeyObservation({ domain: ALPHA, tls: { ...tls, ...extra } }, ALPHA);
    assert.equal(key.complete, false);
    assert.equal(key.spkiSha256, null);
  }
});

test('every contributing source is qualified against the review time; a later authority sample is not assessed', () => {
  const plan = planFor(ALPHA);
  const body = dnsChangeRecheck(ALPHA);
  const LATER_SAMPLE = '2026-08-23T00:00:00.000Z', FILE_AT = '2026-08-24T00:00:00.000Z';
  body.dns.delegation.observedAt = LATER_SAMPLE;
  const observation = observe(body, ALPHA, FILE_AT);
  const run = (generatedAt: string) => assessDnsMigration({ generatedAt, subjects: [subject(ALPHA)],
    domains: [{ domain: ALPHA, plan, desired: desired(), later: [observation], rollbackClaimedAt: null }], services: [] }).subjects[0]!;
  const asOf22 = run(REVIEW_AT);
  const authority = asOf22.intended.find(check => check.source.startsWith('Direct nameserver'))!;
  assert.deepEqual([authority.state, authority.observed], ['not_verified', null]);
  assert.match(authority.detail, /after this review time/u);
  assert.equal(asOf22.intended.find(check => check.source === 'Registry RDAP publication' && check.record === 'NS')?.state, 'matches');
  assert.equal(asOf22.prerequisite, 'dependency_unverified');
  // Reviewed at the sample's own time, the same rows qualify.
  const asOf23 = run(LATER_SAMPLE);
  assert.equal(asOf23.intended.find(check => check.source.startsWith('Direct nameserver'))?.state, 'matches');
  assert.equal(asOf23.prerequisite, null);
  assert.equal(observation.exportedAt, FILE_AT, 'the file time is kept as provenance');
});

test('tied measurements that differ in MX qualification are inconclusive in either order, while identical ones from different files agree', () => {
  const mxSource = dnsChangeMxRecheck(ALPHA) as unknown as ReturnType<typeof dnsChangeRecheck>;
  const project = (hasMx: boolean | undefined, label: string, exportedAt = RECHECK_AT) => {
    const dns = { ...mxSource.dns, records: { ...mxSource.dns.records, ns: [NEW_NS] }, ...(hasMx === undefined ? {} : { hasMx }) };
    return { ...projectDnsChangeObservation({ domain: ALPHA, availability: { domain: ALPHA, observationHostname: ALPHA, dns }, rdap: mxSource.rdap,
      rdapDiagnostic: mxSource.diagnostics.rdap, exportedAt })!, sourceLabel: label };
  };
  const good = project(undefined, 'good'), bad = project(false, 'bad');
  assert.equal(bad.mx.conflicting, true);
  assert.deepEqual(bad.mx.values, good.mx.values);
  const run = (later: typeof good[], options: { rollbackClaimedAt?: string; currentMx?: string } = {}) => {
    const plan = planFor(ALPHA, { proposedMx: INTENDED_MX, ...(options.currentMx ? { currentMx: options.currentMx.split('\n') } : {}) });
    return assessDnsMigration({ generatedAt: REVIEW_AT, subjects: [subject(ALPHA)],
      domains: [{ domain: ALPHA, plan, desired: desired(), later, rollbackClaimedAt: options.rollbackClaimedAt ?? null }], services: [] }).subjects[0]!;
  };
  for (const order of [[good, bad], [bad, good]]) assert.equal(run(order).prerequisite, 'conflicting_observations');
  // Identical evidence in two files with different labels and file times is not a conflict.
  const copy = project(undefined, 'copy', REVIEW_AT);
  for (const order of [[good, copy], [copy, good]]) assert.equal(run(order).prerequisite, null);
  // The same rule applies to a supposed rollback compared with retained before-change MX.
  for (const order of [[good, bad], [bad, good]]) {
    const rollback = run(order, { rollbackClaimedAt: PLAN_AT.replace('00:00:00', '12:00:00'), currentMx: INTENDED_MX }).rollback!;
    assert.equal(rollback.checks.length, 0);
    assert.match(rollback.detail, /disagree/u);
  }
});
