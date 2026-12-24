import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import test from 'node:test';
import { runCli, type CliDependencies } from '../cli/runner.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { projectDnsChangeObservation, readDnsChangePlan, reviewDnsChange, reviewDnsChangeMx, verifyDnsChange } from '../packages/investigation/dns-change-verification.mts';
import { compareDnsChangeRechecks, compareRecheckMx } from '../packages/investigation/dns-change-recheck-comparison.mts';
import { dnsChangeGaps, dnsChangeMxRecheck, dnsChangePlan, dnsChangeRecheck, INTENDED_MX, NEW_NS, OLD_NS, PLAN_AT, RECHECK_AT } from './dns-change-verification-fixture.mts';
import { fastCheckParameters } from './helpers/fast-check-config.mts';

const DOMAIN = 'example.test';
function recheck(scope = DOMAIN) {
  const later = dnsChangeRecheck(DOMAIN);
  return { ...later, domain: DOMAIN, rdapDiagnostic: later.diagnostics.rdap,
    availability: { domain: DOMAIN, observationHostname: scope, dns: later.dns } };
}
const plan = () => readDnsChangePlan(JSON.stringify(dnsChangePlan(DOMAIN)));
const reportFor = (later: ReturnType<typeof recheck>) => verifyDnsChange(plan(), projectDnsChangeObservation(later)!);

test('a late direct sample cannot borrow a valid recursive clock or vice versa', () => {
  const future = new Date(Date.parse(RECHECK_AT) + 1).toISOString();
  for (const late of ['recursive', 'delegation']) {
    const input = recheck();
    if (late === 'recursive') input.dns.observedAt = future;
    else input.dns.delegation.observedAt = future;
    const review = projectDnsChangeObservation({ ...input, exportedAt: RECHECK_AT })!;
    assert.equal(review.registryNs.observedAt, RECHECK_AT);
    assert.equal(review.recursiveNs.observedAt, late === 'recursive' ? null : RECHECK_AT);
    assert.equal(review.mx.observedAt, review.recursiveNs.observedAt);
    assert.equal(review.authorities[0]?.[1][0]?.observedAt, late === 'delegation' ? null : RECHECK_AT);
    assert.equal(verifyDnsChange(plan(), review).rows.some(item => item.observedAt === future), false);
  }
});

test('keeps later registry, sampled authorities, and recursive observations distinct', () => {
  const report = reportFor(recheck());
  assert.equal(report.gate.pass, false);
  assert.deepEqual(report.rows.map(row => [row.source, row.record, row.state]), [
    ['Registry RDAP publication', 'NS', 'matches'], ['Registry RDAP publication', 'DS', 'matches'],
    ['Recursive resolver', 'NS', 'differs'], [`Direct nameserver · ${NEW_NS}`, 'NS', 'matches'],
    ['Direct parent referral', 'NS', 'not_verified'], ['Direct parent publication', 'DS', 'not_verified'],
    ['Recursive resolver', 'DS', 'not_verified'],
  ]);
  assert.deepEqual(report.rows[2]!.before, [OLD_NS]);
  assert.deepEqual(report.rows[2]!.planned, [NEW_NS]);
  assert.deepEqual(report.rows[2]!.observed, [OLD_NS]);
  assert.equal(report.rows[3]!.before, null);
});

test('registry scope accepts the DNS spelling of the same name but no different domain', () => {
  const later = recheck();
  later.dns.records.ns = [NEW_NS];
  later.rdap.parsed.domain = DOMAIN.toUpperCase();
  assert.deepEqual(reportFor(later).rows.slice(0, 3).map(row => row.state), ['matches', 'matches', 'matches']);
  assert.equal(reportFor(later).gate.pass, true);
  later.rdap.parsed.domain = 'OTHER.TEST';
  assert.deepEqual(reportFor(later).rows.slice(0, 3).map(row => row.state), ['not_verified', 'not_verified', 'matches']);
  assert.equal(reportFor(later).gate.pass, false);
});

test('withholds truncated, contradictory, wrong-scope and non-later observations', () => {
  const later = recheck('child.example.test');
  later.rdapDiagnostic.fetchedAt = PLAN_AT;
  later.dns.delegation.authorities[0]!.attempts.push({ state: 'success', nameservers: [OLD_NS] });
  const report = reportFor(later);
  assert.equal(report.rows[0]!.state, 'not_verified');
  assert.equal(report.rows[2]!.state, 'not_verified');
  assert.equal(report.rows[2]!.observed, null);
  assert.deepEqual(report.rows.slice(3, 5).map(row => row.state), ['matches', 'differs']);
  const aged = recheck();
  aged.dns.diagnostics.ns.truncated = true;
  aged.dns.records.ns = [NEW_NS];
  aged.rdap.parsed.dsDataTruncated = true;
  assert.deepEqual(reportFor(aged).rows.slice(0, 3).map(row => row.state), ['matches', 'not_verified', 'not_verified']);
  aged.rdap.parsed.dsDataTruncated = false;
  Object.assign(aged.rdap.parsed, { serverTruncated: true });
  assert.deepEqual(reportFor(aged).rows.slice(0, 2).map(row => row.state), ['not_verified', 'not_verified']);
  assert.throws(() => verifyDnsChange(plan(), { ...projectDnsChangeObservation(recheck())!, domain: 'other.test' }), /same registration domain/u);
  const invalid = dnsChangePlan(DOMAIN, { proposedNameservers: `${NEW_NS}\nhttps://not-a-name.example` });
  assert.throws(() => readDnsChangePlan(JSON.stringify(invalid)), /complete intended inputs/u);
});

test('only explicit unsigned registry publication can support an intended DS removal', () => {
  const removal = readDnsChangePlan(JSON.stringify(dnsChangePlan(DOMAIN, { dnssecChange: 'disable', proposedDs: '' })));
  const later = recheck();
  later.dns.records.ns = [NEW_NS];
  later.rdap.parsed.dsData = [];
  assert.equal(verifyDnsChange(removal, projectDnsChangeObservation(later)!).rows[1]!.state, 'not_verified');
  later.rdap.parsed.delegationSigned = false;
  const verified = verifyDnsChange(removal, projectDnsChangeObservation(later)!);
  assert.equal(verified.gate.pass, true);
  assert.deepEqual(verified.rows[1]!.planned, []);
  assert.equal(verified.rows[1]!.state, 'matches');
  assert.equal(verified.rows.find(row => row.source === 'Direct parent publication')?.state, 'not_verified');
});

test('recheck list names required gaps without treating optional or missing evidence as a mismatch', () => {
  const scenario = dnsChangeGaps(DOMAIN);
  const { later } = scenario;
  const plan = readDnsChangePlan(JSON.stringify(scenario.plan));
  const project = () => projectDnsChangeObservation({ domain: DOMAIN, availability: { domain: DOMAIN, dns: later.dns },
    rdap: later.rdap, rdapDiagnostic: later.diagnostics.rdap })!;
  const result = reviewDnsChange(plan, project());
  assert.equal(result.verification.gate.pass, false);
  assert.deepEqual(result.rechecks.map(row => [row.source, row.reason, row.address, row.observed]), [
    ['Recursive resolver', 'differs', null, [OLD_NS]],
    [`Direct nameserver · ${NEW_NS} · sample 2`, 'unreachable', scenario.unreachableAddress, null],
    [`Direct nameserver · ${scenario.unsampled}`, 'no_sample', null, null],
  ]);
  assert.deepEqual(verifyDnsChange(plan, project()), result.verification);
  assert.ok(!Object.hasOwn(result.verification, 'rechecks'));
  later.dns.delegation.authorities[0]!.attempts[1]!.address = 'not an IP address';
  assert.equal(reviewDnsChange(plan, project()).rechecks[1]!.address, null);
});

test('explains the Deep Lookup sample limit and incomplete address coverage without passing either', () => {
  for (const [planned, sampled, unreachable] of [[4, 4, false], [5, 4, false], [8, 4, false], [2, 2, true]] as const) {
    const names = Array.from({ length: planned }, (_, index) => `ns${index + 1}.example.test`);
    const later = recheck();
    later.rdap.parsed.nameservers = names;
    later.dns.records.ns = names;
    later.dns.delegation.authorities = names.slice(0, sampled).map((nameserver, index) => ({
      nameserver, state: 'success', nameservers: names, attempts: [{ state: 'success', nameservers: names },
        ...(unreachable && index === 0 ? [{ state: 'unreachable', nameservers: [] }] : [])],
    }));
    const rehearsal = readDnsChangePlan(JSON.stringify(dnsChangePlan(DOMAIN, { proposedNameservers: names.join('\n') })));
    const verified = verifyDnsChange(rehearsal, projectDnsChangeObservation(later)!);
    assert.equal(verified.gate.pass, planned === sampled && !unreachable);
    const gaps = verified.rows.filter(row => row.required && row.state === 'not_verified');
    assert.equal(gaps.length, planned - sampled + Number(unreachable));
    for (const gap of gaps) {
      assert.equal(gap.observedAt, unreachable ? RECHECK_AT : null);
      assert.match(gap.detail, unreachable ? /address was unreachable/u : /No direct sample was retained/u);
    }
  }
});

test('CLI accepts the saved Lookup and portable writers without widening portable disclosure', async () => {
  const later = recheck();
  const evidence = JSON.stringify(buildLookupEvidence({
    query: DOMAIN, type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, diagnostics: later.diagnostics,
    rdap: later.rdap, availability: { ...later.availability, applicable: true, state: 'registered', confidence: 'high' },
  }, { generatedAt: RECHECK_AT }));
  const saved = serializeCliLookupDocument(buildCliLookupDocument(DOMAIN, {
    type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, isSubdomain: false, value: DOMAIN,
  }, { diagnostics: later.diagnostics, rdap: later.rdap,
    availability: { ...later.availability, applicable: true, state: 'registered', confidence: 'high' } }, RECHECK_AT, 'deep'));
  assert.equal((await parseLookupEvidenceReplay(evidence)).dnsChangeObservation, undefined);
  const bytes = JSON.stringify(dnsChangePlan(DOMAIN));
  let stdout = '', requests = 0;
  const args = ['review-evidence', 'plan.json', '--against-lookup', 'later.json', '--strict-exit'];
  const dependencies = (selected: string): CliDependencies => ({
    stdout: { write(chunk: string) { stdout += chunk; } }, now: () => RECHECK_AT,
    readArtifactInput: path => path === 'plan.json' ? bytes : selected,
    runUnifiedLookup: async () => { requests++; throw new Error('Unexpected request'); },
  });
  for (const [selected, authority] of [[saved, 'matches'], [evidence, 'not_verified']] as const) {
    stdout = '';
    const code = await runCli([...args, '--json'], dependencies(selected));
    assert.equal(code, 4);
    const result = JSON.parse(stdout).result;
    assert.deepEqual(result.rows.slice(0, 3), reportFor(later).rows.slice(0, 3));
    assert.equal(result.rows.find((row: { source: string }) => row.source.includes(NEW_NS))?.state, authority);
    assert.doesNotMatch(stdout, /later\.json|plan\.json/u);
  }
  stdout = '';
  assert.equal(await runCli(args, dependencies(saved)), 4);
  assert.match(stdout, /Direct parent publication · DS:.*\n.*\n.*\n *Observed: Not retained/u);
  assert.ok(stdout.includes('Before: ' + OLD_NS));
  assert.ok(stdout.includes('Planned: ' + NEW_NS));
  assert.doesNotMatch(stdout, /later\.json|plan\.json/u);
  assert.equal(requests, 0);
});

function mxLater(...args: Parameters<typeof dnsChangeMxRecheck>) {
  const later = dnsChangeMxRecheck(...args);
  later.dns.records.ns = [NEW_NS];
  return { ...later, domain: DOMAIN, rdapDiagnostic: later.diagnostics.rdap,
    availability: { domain: DOMAIN, observationHostname: DOMAIN as string, dns: later.dns } };
}
test('MX recheck direction needs complete answers and strictly ordered resolver clocks', () => {
  const plan = mxPlan();
  const current = reviewDnsChangeMx(plan, projectDnsChangeObservation(mxLater(DOMAIN))!);
  const earlier = mxLater(DOMAIN, [{ priority: 30, exchange: 'mx-before.example' }]);
  const compare = () => compareRecheckMx(plan, projectDnsChangeObservation(earlier)!, current).state;
  assert.equal(compare(), 'unordered');
  earlier.dns.observedAt = '2026-08-20T12:00:00.000Z';
  assert.equal(compare(), 'changed');
  earlier.dns.diagnostics.mx.truncated = true;
  assert.equal(compare(), 'not_comparable');
});

const mxPlan = (proposedMx = INTENDED_MX) => readDnsChangePlan(JSON.stringify(dnsChangePlan(DOMAIN, { proposedMx })));

test('a cutover can pass delegation while the separately selected MX set differs', () => {
  const later = mxLater(DOMAIN, [{ priority: 10, exchange: 'mx-intended.example' }, { priority: 30, exchange: 'mx-before.example' }]);
  const plan = mxPlan();
  const observation = projectDnsChangeObservation(later)!;
  const verification = verifyDnsChange(plan, observation);
  assert.equal(verification.gate.pass, true);
  assert.ok(!Object.hasOwn(verification, 'mx'));
  const mx = reviewDnsChangeMx(plan, observation);
  assert.equal(mx.state, 'differs');
  assert.equal(mx.observedAt, RECHECK_AT);
  assert.deepEqual(mx.intended, ['10 mx-intended.example', '20 mx-backup.example']);
  assert.deepEqual(mx.observed, ['10 mx-intended.example', '30 mx-before.example']);
  assert.deepEqual(mx.pairs.map(pair => [pair.exchange, pair.state]), [
    ['mx-intended.example', 'matches'], ['mx-backup.example', 'missing'], ['mx-before.example', 'unexpected'],
  ]);
  assert.match(mx.limitations.join(' '), /does not prove that mail is delivered/u);
});

test('MX matches only a complete later answer and compares priority only where intended', () => {
  const observation = projectDnsChangeObservation(mxLater(DOMAIN))!;
  const exact = reviewDnsChangeMx(mxPlan(), observation);
  assert.equal(exact.state, 'matches');
  assert.equal(exact.observedOutcome, 'Records returned');
  assert.deepEqual(exact.pairs.map(pair => [pair.intendedPriorities, pair.observedPriorities]), [[[10], [10]], [[20], [20]]]);
  const reordered = reviewDnsChangeMx(mxPlan('20 mx-intended.example\n10 mx-backup.example'), observation);
  assert.equal(reordered.state, 'differs');
  assert.deepEqual(reordered.pairs.map(pair => pair.state), ['priority_differs', 'priority_differs']);
  const hostsOnly = reviewDnsChangeMx(mxPlan('mx-intended.example\nmx-backup.example'), observation);
  assert.equal(hostsOnly.state, 'matches');
  assert.equal(hostsOnly.pairs[0]!.intendedPriorityUnspecified, true);
  const nullMx = projectDnsChangeObservation(mxLater(DOMAIN, [{ priority: 0, exchange: '' }]))!;
  assert.equal(reviewDnsChangeMx(mxPlan('0 .'), nullMx).state, 'matches');
  // An explicit derived flag must agree with a null MX answer; an omitted flag leaves the retained answer comparable.
  const declaredNull = mxLater(DOMAIN, [{ priority: 0, exchange: '' }]);
  assert.equal(Object.hasOwn(declaredNull.availability.dns, 'hasNullMx'), false);
  for (const [hasNullMx, expected] of [[true, 'matches'], [false, 'not_verified']] as const) {
    const later = mxLater(DOMAIN, [{ priority: 0, exchange: '' }]);
    Object.assign(later.availability.dns, { hasNullMx });
    const review = reviewDnsChangeMx(mxPlan('0 .'), projectDnsChangeObservation(later)!);
    assert.equal(review.state, expected, `hasNullMx: ${hasNullMx}`);
    if (expected === 'not_verified') assert.match(review.detail, /derived mail fields disagree/u);
  }
  const removed = reviewDnsChangeMx(mxPlan(), projectDnsChangeObservation(mxLater(DOMAIN, []))!);
  assert.equal(removed.state, 'differs');
  assert.deepEqual(removed.observed, []);
  assert.equal(removed.observedOutcome, 'No data for this record type (NODATA)');
});

test('missing, partial, stale, conflicting and wrong-host MX evidence is never a match or an absence', () => {
  const cases: Array<[string, ReturnType<typeof mxLater>, RegExp]> = [];
  const wrongHost = mxLater(DOMAIN); wrongHost.availability.observationHostname = 'mail.example.test';
  cases.push(['wrong host', wrongHost, /observed mail\.example\.test, not example\.test/u]);
  const partial = mxLater(DOMAIN); partial.dns.diagnostics.mx = { status: 'success', detail: 'records', truncated: true, discarded: 0 };
  cases.push(['partial', partial, /truncated or partly discarded/u]);
  const legacy = mxLater(DOMAIN, [], { status: 'not_found', truncated: false, discarded: 0 });
  cases.push(['legacy negative', legacy, /not recorded completely/u]);
  const failed = mxLater(DOMAIN, [], { status: 'error', detail: 'timeout', truncated: false, discarded: 0 });
  cases.push(['failed', failed, /failed or its answer/u]);
  const stale = mxLater(DOMAIN); stale.dns.observedAt = PLAN_AT;
  cases.push(['stale', stale, /after the rehearsal was not established/u]);
  const conflicting = mxLater(DOMAIN); conflicting.dns.mxHosts = ['mx-other.example'];
  cases.push(['conflicting', conflicting, /derived mail fields disagree/u]);
  const absent = mxLater(DOMAIN); delete (absent.dns.records as { mx?: unknown }).mx;
  cases.push(['missing', absent, /not recorded completely|could not be read/u]);
  for (const [label, later, detail] of cases) {
    const result = reviewDnsChangeMx(mxPlan(), projectDnsChangeObservation(later)!);
    assert.equal(result.state, 'not_verified', label);
    assert.equal(result.observed, null, label);
    assert.deepEqual(result.pairs, [], label);
    assert.match(result.detail, detail, label);
  }
  assert.match(reviewDnsChangeMx(mxPlan(''), projectDnsChangeObservation(mxLater(DOMAIN))!).detail, /does not specify an intended MX set/u);
  const unreadable = dnsChangePlan(DOMAIN, { proposedMx: INTENDED_MX });
  (unreadable.analystProposed as { mx: unknown }).mx = ['10 mx-intended.example', 42];
  const plan = readDnsChangePlan(JSON.stringify(unreadable));
  assert.equal(plan.intendedMx, null);
  assert.equal(verifyDnsChange(plan, projectDnsChangeObservation(mxLater(DOMAIN))!).gate.pass, true);
  assert.match(reviewDnsChangeMx(plan, projectDnsChangeObservation(mxLater(DOMAIN))!).detail, /could not be read/u);
});

test('contradictory source states, mail mirrors and invalid Null MX sets never verify a required match', () => {
  const check = (later: ReturnType<typeof mxLater>, intended = INTENDED_MX) =>
    reviewDnsChangeMx(mxPlan(intended), projectDnsChangeObservation(later)!, { required: true });
  const skipped = mxLater(DOMAIN);
  skipped.dns.status = 'skipped';
  assert.equal(check(skipped).state, 'not_verified');
  const partialElsewhere = mxLater(DOMAIN);
  partialElsewhere.dns.status = 'partial';
  assert.equal(check(partialElsewhere).state, 'matches');
  const conflicting = mxLater(DOMAIN);
  Object.assign(conflicting.availability, { hasMx: false, mxHosts: [] });
  assert.equal(check(conflicting).state, 'not_verified');
  for (const rrset of [
    [{ priority: 5, exchange: '.' }],
    [{ priority: 0, exchange: '.' }, { priority: 10, exchange: 'mx-intended.example' }],
  ]) {
    assert.equal(check(mxLater(DOMAIN, rrset), rrset.map(item => `${item.priority} ${item.exchange}`).join('\n')).state, 'not_verified');
    assert.equal(check(mxLater(DOMAIN, rrset)).state, 'not_verified');
  }
});

test('CLI reports a selected MX check separately without changing default output or strict exit', async () => {
  const later = mxLater(DOMAIN, [{ priority: 10, exchange: 'mx-intended.example' }, { priority: 30, exchange: 'mx-before.example' }]);
  const availability = { ...later.availability, applicable: true, state: 'registered', confidence: 'high' };
  const saved = serializeCliLookupDocument(buildCliLookupDocument(DOMAIN, {
    type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, isSubdomain: false, value: DOMAIN,
  }, { diagnostics: later.diagnostics, rdap: later.rdap, availability }, RECHECK_AT, 'deep'));
  const evidence = JSON.stringify(buildLookupEvidence({
    query: DOMAIN, type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, diagnostics: later.diagnostics,
    rdap: later.rdap, availability,
  }, { generatedAt: RECHECK_AT }));
  const bytes = JSON.stringify(dnsChangePlan(DOMAIN, { proposedMx: INTENDED_MX }));
  let stdout = '', stderr = '', requests = 0;
  const run = (args: string[], selected = saved) => {
    stdout = ''; stderr = '';
    return runCli(['review-evidence', 'plan.json', '--against-lookup', 'later.json', ...args], {
      stdout: { write(chunk: string) { stdout += chunk; } }, stderr: { write(chunk: string) { stderr += chunk; } },
      now: () => RECHECK_AT, readArtifactInput: path => path === 'plan.json' ? bytes : selected,
      runUnifiedLookup: async () => { requests++; throw new Error('Unexpected request'); },
    } as CliDependencies);
  };
  assert.equal(await run(['--json', '--strict-exit']), 0);
  const plain = JSON.parse(stdout);
  assert.equal(plain.result.gate.pass, true);
  assert.ok(!Object.hasOwn(plain, 'intendedChecks'));
  assert.equal(await run(['--strict-exit']), 0);
  assert.doesNotMatch(stdout, /Intended MX/u);
  const defaultText = stdout;

  assert.equal(await run(['--check-intended', 'mx', '--json', '--strict-exit']), 0);
  const selected = JSON.parse(stdout);
  assert.deepEqual(selected.result, plain.result);
  assert.equal(selected.intendedChecks.length, 1);
  assert.equal(selected.intendedChecks[0].state, 'differs');
  assert.deepEqual(selected.intendedChecks[0].observed, ['10 mx-intended.example', '30 mx-before.example']);
  assert.equal(await run(['--check-intended', 'mx']), 0);
  assert.match(stdout, /Intended MX · example\.test: Differs from intended MX\n {4}Intended: 10 mx-intended\.example · 20 mx-backup\.example\n {4}Observed: 10 mx-intended\.example · 30 mx-before\.example \(Recursive resolver, /u);
  assert.match(stdout, /mx-backup\.example: Not observed · intended 20 · observed none/u);
  assert.equal(stdout.replace(/ {2}Intended MX[\s\S]*?does not change the strict NS and DS result\.\n/u, ''), defaultText);

  assert.equal(await run(['--check-intended', 'mx', '--json'], evidence), 0);
  const portable = JSON.parse(stdout).intendedChecks[0];
  assert.deepEqual(portable, selected.intendedChecks[0]);
  assert.doesNotMatch(stdout, /later\.json|plan\.json/u);
  assert.notEqual(await runCli(['review-evidence', 'plan.json', '--check-intended', 'mx'], {
    stdout: { write() {} }, stderr: { write(chunk: string) { stderr += chunk; } }, readArtifactInput: () => bytes,
  } as CliDependencies), 0);
  assert.equal(requests, 0);
});

test('an explicitly required MX match gates the exit status without changing the reported reasons or the NS/DS gate', async () => {
  const savedLookup = (mx: Parameters<typeof mxLater>[1]) => {
    const later = mxLater(DOMAIN, mx);
    return serializeCliLookupDocument(buildCliLookupDocument(DOMAIN, {
      type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, isSubdomain: false, value: DOMAIN,
    }, { diagnostics: later.diagnostics, rdap: later.rdap, availability: { ...later.availability, applicable: true, state: 'registered', confidence: 'high' } }, RECHECK_AT, 'deep'));
  };
  const matching = savedLookup([{ priority: 10, exchange: 'mx-intended.example' }, { priority: 20, exchange: 'mx-backup.example' }]);
  const differing = savedLookup([{ priority: 10, exchange: 'mx-intended.example' }, { priority: 30, exchange: 'mx-before.example' }]);
  const plans = {
    passing: JSON.stringify(dnsChangePlan(DOMAIN, { proposedMx: INTENDED_MX })),
    unspecified: JSON.stringify(dnsChangePlan(DOMAIN, { proposedMx: '' })),
    failing: JSON.stringify(dnsChangePlan(DOMAIN, { proposedMx: INTENDED_MX, proposedNameservers: 'ns-other.example' })),
  };
  let stdout = '', requests = 0;
  const run = async (plan: string, later: string, args: string[]) => {
    stdout = '';
    const code = await runCli(['review-evidence', 'plan.json', '--against-lookup', 'later.json', ...args], {
      stdout: { write(chunk: string) { stdout += chunk; } }, stderr: { write() {} },
      now: () => RECHECK_AT, readArtifactInput: path => path === 'plan.json' ? plan : later,
      runUnifiedLookup: async () => { requests++; throw new Error('Unexpected request'); },
    } as CliDependencies);
    return { code, report: args.includes('--json') ? JSON.parse(stdout) : null };
  };
  const required = ['--check-intended', 'mx', '--require-intended', 'mx', '--json'];
  // [plan, later, extra, exit, MX state, NS/DS gate]
  const cases: ReadonlyArray<readonly [string, string, readonly string[], number, string, boolean]> = [
    [plans.passing, matching, [], 0, 'matches', true],
    [plans.passing, differing, [], 4, 'differs', true],
    [plans.unspecified, matching, [], 4, 'not_verified', true],
    [plans.failing, matching, [], 0, 'matches', false],
    [plans.failing, matching, ['--strict-exit'], 4, 'matches', false],
    [plans.passing, matching, ['--strict-exit'], 0, 'matches', true],
  ];
  for (const [plan, later, extra, exit, state, gate] of cases) {
    const checked = await run(plan, later, [...required, ...extra]);
    const ordinary = await run(plan, later, ['--check-intended', 'mx', '--json', ...extra]);
    assert.equal(checked.code, exit, `${state} ${extra.join(' ')}`);
    assert.deepEqual([checked.report.intendedChecks[0].state, checked.report.result.gate.pass, checked.report.intendedChecks[0].required], [state, gate, true]);
    // The result, state and reason equal the ordinary check; only the requirement and its limitation differ.
    const { required: _required, limitations, ...rest } = checked.report.intendedChecks[0];
    const { limitations: ordinaryLimitations, ...ordinaryRest } = ordinary.report.intendedChecks[0];
    assert.deepEqual([rest, checked.report.result], [ordinaryRest, ordinary.report.result]);
    assert.ok(!Object.hasOwn(ordinary.report.intendedChecks[0], 'required'));
    assert.match(limitations.at(-1), /required: any state other than matches returns exit 4/u);
    assert.match(ordinaryLimitations.at(-1), /does not change the strict NS and DS result or the exit status/u);
    // Ordinary --check-intended never changes the exit status.
    assert.equal(ordinary.code, extra.includes('--strict-exit') && !gate ? 4 : 0);
  }
  await run(plans.passing, differing, ['--check-intended', 'mx', '--require-intended', 'mx']);
  assert.match(stdout, /Required match: not satisfied, so the exit status is 4\./u);
  assert.equal((await run(plans.passing, matching, ['--require-intended', 'mx'])).code, 2, 'a requirement needs its comparison');
  assert.equal(requests, 0);
});

type Attempt = Readonly<{ address: string; state: string; nameservers: readonly string[] }>;
/** One recheck of the gaps scenario whose registry, resolver and direct samples all carry the given observation time. */
function gapsObservation(attempts: readonly Attempt[], observedAt: string, options: Readonly<{ registryNs?: readonly string[]; recursiveNs?: readonly string[] }> = {}) {
  const scenario = dnsChangeGaps(DOMAIN);
  const planned = [NEW_NS, scenario.unsampled];
  const dns = { ...scenario.later.dns, observedAt, ...(options.recursiveNs ? { records: { ns: [...options.recursiveNs] } } : {}),
    delegation: { ...scenario.later.dns.delegation, observedAt, authorities: [{ nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts }] } };
  return projectDnsChangeObservation({ domain: DOMAIN, availability: { domain: DOMAIN, dns },
    rdap: { parsed: { ...scenario.later.rdap.parsed, ...(options.registryNs ? { nameservers: [...options.registryNs] } : {}) } },
    rdapDiagnostic: { ...scenario.later.diagnostics.rdap, fetchedAt: observedAt } })!;
}
const gapsPlan = () => readDnsChangePlan(JSON.stringify(dnsChangeGaps(DOMAIN).plan));
const EARLY = '2026-08-20T06:00:00.000Z', MIDDLE = '2026-08-20T12:00:00.000Z', LATE = '2026-08-20T18:00:00.000Z';

test('two rechecks are compared row by row by observation time, without letting an earlier match rescue a later failure', () => {
  const { unsampled, unreachableAddress } = dnsChangeGaps(DOMAIN);
  const planned = [NEW_NS, unsampled];
  const v4 = { address: '192.0.2.8', state: 'success', nameservers: planned };
  const earlier = gapsObservation([v4, { address: unreachableAddress, state: 'unreachable', nameservers: [] }], EARLY);
  const recovered = gapsObservation([v4, { address: unreachableAddress, state: 'success', nameservers: planned }], MIDDLE);

  const improved = compareDnsChangeRechecks(gapsPlan(), earlier, recovered);
  assert.deepEqual(improved.resolvedBlockers.map(row => [row.source, row.address, row.state, row.earlier?.state, row.earlier?.reason, row.earlier?.observedAt, row.observedAt]),
    [[`Direct nameserver · ${NEW_NS} · sample 2`, unreachableAddress, 'matches', 'not_verified', 'unreachable', EARLY, MIDDLE]]);
  assert.deepEqual([improved.changedBlockers, improved.unordered, improved.newlySampled], [[], [], []]);
  assert.deepEqual([improved.earlier.gate.pass, improved.later.gate.pass], [false, false], 'each strict result stays independent');

  // The same sampled address that matched earlier and now differs is a new blocker; the earlier match is context only.
  const regressed = gapsObservation([{ ...v4, nameservers: [OLD_NS] }, { address: unreachableAddress, state: 'success', nameservers: planned }], LATE);
  const worse = compareDnsChangeRechecks(gapsPlan(), recovered, regressed);
  assert.deepEqual(worse.changedBlockers.map(row => [row.address, row.state, row.reason, row.earlier?.state]), [['192.0.2.8', 'differs', 'differs', 'matches']]);
  assert.deepEqual(worse.resolvedBlockers, []);

  // A sample of a different address is newly sampled, not a resolution, and the earlier sample was not rechecked.
  const moved = gapsObservation([{ address: '192.0.2.99', state: 'success', nameservers: planned }], LATE);
  const shifted = compareDnsChangeRechecks(gapsPlan(), earlier, moved);
  assert.deepEqual(shifted.newlySampled.map(row => [row.address, row.state, row.earlier]), [['192.0.2.99', 'matches', null]]);
  assert.deepEqual(shifted.resolvedBlockers, []);
  assert.deepEqual(shifted.notRechecked.map(row => [row.address, row.reason]), [[unreachableAddress, 'unreachable']]);
  // The versioned verification report is unchanged by the presentation aid.
  assert.ok(!Object.hasOwn(verifyDnsChange(gapsPlan(), earlier), 'rowAddresses'));
});

test('equal, missing or reversed observation times are unordered context, never a resolved blocker', async () => {
  const { unsampled, unreachableAddress } = dnsChangeGaps(DOMAIN);
  const planned = [NEW_NS, unsampled];
  const v4 = { address: '192.0.2.8', state: 'success', nameservers: planned };
  const blocked = (at: string) => gapsObservation([v4, { address: unreachableAddress, state: 'unreachable', nameservers: [] }], at);
  const clear = (at: string) => gapsObservation([v4, { address: unreachableAddress, state: 'success', nameservers: planned }], at);
  for (const [first, second] of [[MIDDLE, MIDDLE], [LATE, MIDDLE]] as const) {
    const result = compareDnsChangeRechecks(gapsPlan(), blocked(first), clear(second));
    assert.deepEqual([result.resolvedBlockers, result.changedBlockers], [[], []], `${first} -> ${second}`);
    assert.deepEqual(result.unordered.map(row => [row.address, row.state, row.earlier?.state]), [[unreachableAddress, 'matches', 'not_verified']]);
  }
  await fc.assert(fc.property(fc.integer({ min: 0, max: 86_400_000 }), fc.integer({ min: 0, max: 86_400_000 }), (a, b) => {
    const base = Date.parse('2026-08-20T01:00:00.000Z');
    const result = compareDnsChangeRechecks(gapsPlan(), blocked(new Date(base + a).toISOString()), clear(new Date(base + b).toISOString()));
    // Progress is reported exactly when the earlier row is strictly older.
    return (result.resolvedBlockers.length === 1) === (a < b) && result.resolvedBlockers.length + result.unordered.length === 1;
  }), fastCheckParameters(60, 4242));
});

test('a newer saved Lookup read through the evidence reader never makes an older live recheck look like progress', async () => {
  const scenario = dnsChangeGaps(DOMAIN);
  const planned = [NEW_NS, scenario.unsampled];
  const savedEvidence = (observedAt: string, registryNs: readonly string[]) => buildLookupEvidence({ query: DOMAIN, type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN,
    diagnostics: { ...scenario.later.diagnostics, rdap: { ...scenario.later.diagnostics.rdap, fetchedAt: observedAt } },
    rdap: { parsed: { ...scenario.later.rdap.parsed, nameservers: [...registryNs] } },
    availability: { domain: DOMAIN, observationHostname: DOMAIN, dns: { ...scenario.later.dns, observedAt, records: { ns: planned } }, applicable: true, state: 'registered', confidence: 'high' },
  } as unknown as Parameters<typeof buildLookupEvidence>[0], { generatedAt: RECHECK_AT });
  const read = async (evidence: unknown) => (await parseLookupEvidenceReplay(new TextEncoder().encode(JSON.stringify(evidence)), { includeDnsChangeObservation: true })).dnsChangeObservation!;
  // The saved file observed the old registry NS after the live result observed the planned set.
  const newerSaved = await read(savedEvidence(LATE, [OLD_NS]));
  const olderLive = gapsObservation([], EARLY, { registryNs: planned, recursiveNs: planned });
  const reversed = compareDnsChangeRechecks(gapsPlan(), newerSaved, olderLive);
  assert.equal(reversed.directSamplesCompared, false);
  assert.deepEqual([reversed.resolvedBlockers, reversed.changedBlockers], [[], []]);
  assert.deepEqual(reversed.unordered.map(row => [row.source, row.record, row.state, row.earlier?.state, row.earlier?.observedAt, row.observedAt]),
    [['Registry RDAP publication', 'NS', 'matches', 'differs', LATE, EARLY]]);
  // The same files in true observation order report the registry row as resolved, with its two exact times.
  const olderSaved = await read(savedEvidence(EARLY, [OLD_NS]));
  const newerLive = gapsObservation([], LATE, { registryNs: planned, recursiveNs: planned });
  const forward = compareDnsChangeRechecks(gapsPlan(), olderSaved, newerLive);
  assert.deepEqual(forward.resolvedBlockers.map(row => [row.source, row.record, row.earlier?.observedAt, row.observedAt]), [['Registry RDAP publication', 'NS', EARLY, LATE]]);
  assert.ok([...forward.resolvedBlockers, ...forward.changedBlockers, ...forward.unordered].every(row => !row.source.startsWith('Direct nameserver')));
});

test('a blocker whose complete answer changes is reported as changed evidence, and a reordered set is not a change', async () => {
  const { unsampled } = dnsChangeGaps(DOMAIN);
  const recursive = (at: string, ns: readonly string[]) => gapsObservation([], at, { recursiveNs: ns });
  const changed = compareDnsChangeRechecks(gapsPlan(), recursive(EARLY, [OLD_NS]), recursive(LATE, ['ns-other.example', OLD_NS]));
  assert.deepEqual(changed.changedEvidence.map(row => [row.source, row.state, row.earlier?.observed, row.observed, row.earlier?.observedAt, row.observedAt]),
    [['Recursive resolver', 'differs', [OLD_NS], [OLD_NS, 'ns-other.example'], EARLY, LATE]]);
  assert.deepEqual([changed.changedBlockers, changed.resolvedBlockers, changed.earlier.gate.pass, changed.later.gate.pass], [[], [], false, false]);
  // Without an established order the same change is context only.
  assert.deepEqual(compareDnsChangeRechecks(gapsPlan(), recursive(LATE, [OLD_NS]), recursive(EARLY, ['ns-other.example'])).unordered.map(row => row.source), ['Recursive resolver']);
  const pool = [OLD_NS, 'ns-other.example', 'ns-third.example', 'ns-fourth.example'];
  await fc.assert(fc.property(fc.shuffledSubarray(pool, { minLength: 1 }), fc.boolean(), (set, alter) => {
    const later = alter ? [...set.filter(value => value !== 'ns-third.example'), 'ns-fifth.example'] : [...set].reverse();
    const result = compareDnsChangeRechecks(gapsPlan(), recursive(EARLY, set), recursive(LATE, later));
    // Never a change for the same set in another order; always one for a different complete set. Planned values never appear.
    return result.changedEvidence.length === (alter ? 1 : 0) && !set.includes(NEW_NS) && !later.includes(unsampled);
  }), fastCheckParameters(60, 2121));
});
