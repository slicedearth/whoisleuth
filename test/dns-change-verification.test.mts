import assert from 'node:assert/strict';
import test from 'node:test';
import { runCli, type CliDependencies } from '../cli/runner.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { projectDnsChangeObservation, readDnsChangePlan, reviewDnsChange, verifyDnsChange } from '../packages/investigation/dns-change-verification.mts';
import { dnsChangeGaps, dnsChangePlan, dnsChangeRecheck, NEW_NS, OLD_NS, PLAN_AT, RECHECK_AT } from './dns-change-verification-fixture.mts';

const DOMAIN = 'example.test';
function recheck(scope = DOMAIN) {
  const later = dnsChangeRecheck(DOMAIN);
  return { ...later, domain: DOMAIN, rdapDiagnostic: later.diagnostics.rdap,
    availability: { domain: DOMAIN, observationHostname: scope, dns: later.dns } };
}
const plan = () => readDnsChangePlan(JSON.stringify(dnsChangePlan(DOMAIN)));
const reportFor = (later: ReturnType<typeof recheck>) => verifyDnsChange(plan(), projectDnsChangeObservation(later)!);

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
