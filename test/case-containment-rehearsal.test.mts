import assert from 'node:assert/strict';
import { compareControls } from '../frontend/src/lib/analysis/control-comparison.ts';
import { test } from 'node:test';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { caseIncidentObjects } from '../packages/cases/case-object-coverage.mts';
import {
  CONTAINMENT_REHEARSAL_INPUT_SCHEMA,
  evaluateContainmentInput,
  formatContainmentRehearsal,
  parseContainmentControl,
  parseContainmentReference,
  pathPrefixMatches,
  previewContainmentRehearsal,
  readContainmentRehearsalInput,
  type ContainmentControl,
} from '../packages/cases/case-containment-rehearsal.mts';
import { replayZeekDnsCohort } from '../packages/interchange/zeek-dns-preview.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';

const NOW = '2026-03-01T00:00:00.000Z';
const REVIEWED_AT = '2026-03-02T00:00:00.000Z';
const REPORTED = 'https://shared.example/login/verify';
const SUPPORT = 'https://shared.example/support/help';

function sharedHostCase() {
  const record = createCase({ domain: 'shared.example', incidentTarget: REPORTED }, NOW);
  return record;
}

function reported(record: ReturnType<typeof sharedHostCase>) {
  return caseIncidentObjects(record).map(item => item.object).filter(object => object.identifier === REPORTED && object.kind === 'other');
}

function selection(record: ReturnType<typeof sharedHostCase>, control: ContainmentControl, extra: Partial<{ includeExactPaths: boolean; exposure: unknown; protectedReferences: unknown }> = {}) {
  return {
    reportedObjects: reported(record),
    protectedReferences: extra.protectedReferences ?? [{ label: 'Customer support page', reference: SUPPORT }],
    control, exposure: extra.exposure ?? null, includeExactPaths: extra.includeExactPaths ?? false,
  };
}

const hostRule: ContainmentControl = { layer: 'dns_resolver', scope: 'exact_host', value: 'shared.example', httpsPathVisibility: 'not_declared' };
const pathRule: ContainmentControl = { layer: 'http_url', scope: 'path_prefix', value: 'https://shared.example/login', httpsPathVisibility: 'declared' };

test('an overbroad host rule touches the protected support page while a narrower URL rule distinguishes the selected paths', () => {
  const record = sharedHostCase();
  const broad = previewContainmentRehearsal(record, selection(record, hostRule), REVIEWED_AT);
  assert.equal(broad.result, 'touches_protected_reference');
  assert.deepEqual(broad.counts, { intendedMatches: 1, protectedMatches: 1, missedTargets: 0, protectedNotMatched: 0, cannotTest: 0 });
  assert.equal(broad.enforcement, 'not_assessed');
  assert.equal(broad.actionsPerformed, false);

  const narrow = previewContainmentRehearsal(record, selection(record, pathRule), REVIEWED_AT);
  assert.equal(narrow.result, 'distinguishes_selected_inputs');
  assert.deepEqual(narrow.counts, { intendedMatches: 1, protectedMatches: 0, missedTargets: 0, protectedNotMatched: 1, cannotTest: 0 });
  assert.notEqual(narrow.control.digest, broad.control.digest);
  // Redacted by default: paths are digests, never exact values.
  assert.doesNotMatch(JSON.stringify(narrow), /login\/verify|support\/help/u);
  assert.equal(narrow.control.path, null);
  assert.equal(narrow.control.host, 'shared.example');
  const exact = previewContainmentRehearsal(record, selection(record, pathRule, { includeExactPaths: true }), REVIEWED_AT);
  assert.equal(exact.inputs[0]?.path, '/login/verify');
  assert.equal(exact.control.path, '/login');
  assert.equal(exact.inputs[0]?.pathDigest, narrow.inputs[0]?.pathDigest);
  assert.equal(exact.control.digest, narrow.control.digest, 'control identity does not depend on the display opt-in');
});

test('only admitted parts leave the report: rejected rules, queries, fragments and credentials never appear, by default or with exact paths', () => {
  const record = sharedHostCase();
  const references = [
    { label: 'Support with session', reference: 'https://shared.example/support?session=private-session#frag-private' },
    { label: 'Credentialed link', reference: 'https://user:private-password@shared.example/account' },
    { label: 'Unreadable', reference: 'not a url private-note' },
  ];
  for (const includeExactPaths of [false, true]) {
    const rejected = previewContainmentRehearsal(record, { ...selection(record, { ...pathRule, value: 'https://shared.example/login?token=private-token#private-frag' }, { protectedReferences: references }), includeExactPaths }, REVIEWED_AT);
    assert.equal(rejected.control.support, 'unknown_syntax');
    assert.equal(rejected.result, 'not_assessed');
    assert.deepEqual([rejected.control.layer, rejected.control.host, rejected.control.path], [null, null, null]);
    const accepted = previewContainmentRehearsal(record, { ...selection(record, pathRule, { protectedReferences: references }), includeExactPaths }, REVIEWED_AT);
    for (const report of [rejected, accepted]) {
      const surfaces = `${JSON.stringify(report)}\n${formatContainmentRehearsal(report)}`;
      assert.doesNotMatch(surfaces, /private-|user:|not a url/u);
    }
    const support = accepted.inputs.find(item => item.label === 'Support with session')!;
    assert.deepEqual([support.host, support.path, support.queryPresent], ['shared.example', includeExactPaths ? '/support' : null, true]);
    assert.deepEqual(accepted.inputs.filter(item => item.host === null).map(item => item.reason), ['unreadable_reference', 'unreadable_reference']);
  }
});

test('unsupported layers, unknown syntax and invisible HTTPS paths are not assessed rather than missed or safe', () => {
  const record = sharedHostCase();
  const layer = previewContainmentRehearsal(record, selection(record, { ...hostRule, layer: 'next_generation_firewall' }), REVIEWED_AT);
  assert.equal(layer.result, 'not_assessed');
  assert.equal(layer.control.support, 'unsupported_layer');
  assert.equal(layer.counts.missedTargets, 0);
  assert.ok(layer.inputs.every(item => item.outcome === 'cannot_test' && item.reason === 'unsupported_layer'));
  for (const value of ['*.shared.example', 'https://shared.example/login.*', '^shared\\.example$', 'https://shared.example/login?x=1']) {
    const control = value.startsWith('https') ? { ...pathRule, value } : { ...hostRule, value };
    const result = previewContainmentRehearsal(record, selection(record, control), REVIEWED_AT);
    assert.equal(result.control.support, 'unknown_syntax', value);
    assert.equal(result.result, 'not_assessed', value);
  }
  const wrongScope = previewContainmentRehearsal(record, selection(record, { ...hostRule, scope: 'path_prefix' }), REVIEWED_AT);
  assert.equal(wrongScope.control.support, 'unknown_syntax');
  const hidden = previewContainmentRehearsal(record, selection(record, { ...pathRule, httpsPathVisibility: 'not_declared' }), REVIEWED_AT);
  assert.equal(hidden.result, 'not_assessed');
  assert.ok(hidden.inputs.every(item => item.reason === 'path_not_visible'));
  const hostOnly = previewContainmentRehearsal(record, selection(record, pathRule, { protectedReferences: [{ label: 'Whole support host', reference: 'help.shared.example' }] }), REVIEWED_AT);
  assert.equal(hostOnly.inputs[1]?.reason, 'host_only_reference');
  assert.equal(hostOnly.result, 'inputs_not_tested');
});

test('scope semantics distinguish exact and suffix hosts, real path boundaries and ports', () => {
  assert.equal(pathPrefixMatches('/login', '/login'), true);
  assert.equal(pathPrefixMatches('/login', '/login/verify'), true);
  assert.equal(pathPrefixMatches('/login', '/login2'), false);
  assert.equal(pathPrefixMatches('/login/', '/login'), false);
  const evaluate = (control: ContainmentControl, value: string) => evaluateContainmentInput(parseContainmentControl(control), parseContainmentReference(value)).outcome;
  assert.equal(evaluate(hostRule, 'https://cdn.shared.example/a'), 'does_not_match');
  assert.equal(evaluate({ ...hostRule, scope: 'host_and_subdomains' }, 'https://cdn.shared.example/a'), 'matches');
  assert.equal(evaluate({ ...hostRule, scope: 'host_and_subdomains' }, 'https://notshared.example/a'), 'does_not_match');
  assert.equal(evaluate({ ...hostRule, value: 'SHARED.example.' }, 'https://shared.example/x'), 'matches');
  assert.equal(evaluate(pathRule, 'https://shared.example:8443/login'), 'does_not_match');
  assert.equal(evaluate(pathRule, 'http://shared.example/login'), 'does_not_match');
  assert.equal(evaluate(pathRule, 'https://shared.example/a/../login/x?next=1'), 'matches');
  assert.equal(evaluate({ ...pathRule, scope: 'exact_url' }, 'https://shared.example/login/'), 'does_not_match');
  assert.equal(evaluate(pathRule, 'https://192.0.2.1/login'), 'cannot_test');
  assert.equal(evaluate(pathRule, 'https://user:pass@shared.example/login'), 'cannot_test');
  assert.equal(evaluate(pathRule, 'ftp://shared.example/login'), 'cannot_test');
});

test('a DNS-only excerpt cannot verify URL-path impact and keeps rows, not people', () => {
  const record = sharedHostCase();
  const ts = Date.parse('2026-03-01T10:00:00Z') / 1000;
  const bytes = new TextEncoder().encode([
    { ts, query: 'shared.example', qtype: 1, rcode: 0, answers: ['192.0.2.10'], 'id.orig_h': '198.51.100.7', uid: 'Cprivate', _system_name: 'sensor-east' },
    { ts: ts + 60, query: 'shared.example', qtype: 28, rcode: 0, answers: [] },
    { ts: ts + 120, query: 'unrelated.example', qtype: 1, rcode: 0 },
  ].map(row => JSON.stringify(row)).join('\n'));
  const exposure = replayZeekDnsCohort(bytes, { hostnames: ['shared.example'], start: '2026-03-01T00:00:00Z', end: '2026-03-01T23:59:59Z' });
  const narrow = previewContainmentRehearsal(record, selection(record, pathRule, { exposure }), REVIEWED_AT);
  assert.equal(narrow.dnsExposure?.unit, 'rows');
  assert.deepEqual(narrow.dnsExposure?.hostnames.map(item => [item.hostname, item.rows, item.relation]), [['shared.example', 2, 'path_impact_not_verifiable']]);
  const broad = previewContainmentRehearsal(record, selection(record, hostRule, { exposure }), REVIEWED_AT);
  assert.equal(broad.dnsExposure?.hostnames[0]?.relation, 'host_matched_by_rule');
  assert.doesNotMatch(JSON.stringify(broad), /198\.51|192\.0\.2|Cprivate|unrelated\.example/u);
  assert.match(formatContainmentRehearsal(narrow), /cannot verify URL-path impact/u);
  assert.throws(() => previewContainmentRehearsal(record, selection(record, pathRule, { exposure: { ...exposure, rawRows: [] } }), REVIEWED_AT), /structure/u);
});

test('the CLI input reads the same Case export, refuses unretained objects and is deterministic', () => {
  const record = sharedHostCase();
  const input = { schema: CONTAINMENT_REHEARSAL_INPUT_SCHEMA, version: 1, caseExport: { version: CASE_SCHEMA_VERSION, cases: [record] },
    caseId: record.id, selection: selection(record, pathRule) };
  const first = readContainmentRehearsalInput(structuredClone(input), REVIEWED_AT);
  assert.deepEqual(readContainmentRehearsalInput(structuredClone(input), REVIEWED_AT), first);
  assert.equal(first.result, 'distinguishes_selected_inputs');
  const { includeExactPaths: _omitted, exposure: _none, ...minimal } = selection(record, pathRule);
  const defaulted = previewContainmentRehearsal(record, minimal, REVIEWED_AT);
  assert.equal(defaulted.exactPathsIncluded, false);
  assert.doesNotMatch(JSON.stringify(defaulted), /login\/verify/u);
  const foreign = { ...selection(record, pathRule), reportedObjects: [{ kind: 'page', identifier: 'https://shared.example/other', incidentTargetId: 'notretained' }] };
  assert.throws(() => previewContainmentRehearsal(record, foreign, REVIEWED_AT), /not retained/u);
  assert.throws(() => readContainmentRehearsalInput({ ...input, version: 2 }, REVIEWED_AT), /Unsupported/u);
  const updated = updateCase([record], record.id, { incidentTarget: 'https://shared.example/login/other' }, NOW).record;
  assert.equal(caseIncidentObjects(updated).length, 2);
});

import { runCli } from '../cli/runner.mts';

test('review-evidence runs the same evaluator offline, redacted by default, with a strict exit for unresolved rehearsals', async () => {
  const record = sharedHostCase();
  const run = async (control: ContainmentControl, json = true, extra: Parameters<typeof selection>[2] = {}) => {
    let output = '', requests = 0;
    const input = { schema: CONTAINMENT_REHEARSAL_INPUT_SCHEMA, version: 1, caseExport: { version: CASE_SCHEMA_VERSION, cases: [record] },
      caseId: record.id, selection: selection(record, control, extra) };
    const code = await runCli(['review-evidence', 'rehearsal.json', ...(json ? ['--json'] : []), '--strict-exit'], {
      readArtifactInput: () => JSON.stringify(input), now: () => REVIEWED_AT,
      stdout: { write: (value: string) => { output += value; } }, stderr: { write: () => {} },
      runUnifiedLookup: async () => { requests++; throw new Error('No collection'); },
    });
    assert.equal(requests, 0);
    return { code, output };
  };
  const broad = await run(hostRule);
  assert.equal(broad.code, 4);
  const document = JSON.parse(broad.output);
  assert.equal(document.kind, 'containment_rehearsal');
  assert.deepEqual(document.result, previewContainmentRehearsal(record, selection(record, hostRule), REVIEWED_AT));
  assert.doesNotMatch(broad.output, /login\/verify|support\/help/u);
  const narrow = await run(pathRule, false);
  assert.equal(narrow.code, 0);
  assert.match(narrow.output, /Distinguishes the selected inputs only/u);
  assert.equal((await run({ ...pathRule, layer: 'unknown' })).code, 4);
  const queried = { protectedReferences: [{ label: 'Support with session', reference: 'https://shared.example/support?session=private-session#frag' }], includeExactPaths: true };
  for (const json of [true, false]) {
    const rejected = await run({ ...pathRule, value: 'https://shared.example/login?token=private-token' }, json, queried);
    assert.equal(rejected.code, 4);
    assert.doesNotMatch(rejected.output, /private-|#frag/u);
    const opted = await run(pathRule, json, queried);
    assert.match(opted.output, /\/support/u);
    assert.doesNotMatch(opted.output, /private-|#frag/u);
  }
});

import { MAX_ZEEK_COHORT_HOSTNAMES, parseDnsExposureReplay, serialiseDnsExposureReplay } from '../packages/interchange/zeek-dns-preview.mts';

test('a maximum supported replay download reopens and contributes the same bounded cohort to a CLI rehearsal', async () => {
  const record = sharedHostCase();
  const ts = Date.parse('2026-03-01T01:00:00Z') / 1000;
  const hosts = ['shared.example', ...Array.from({ length: MAX_ZEEK_COHORT_HOSTNAMES - 1 }, (_, index) => `h${String(index).padStart(2, '0')}.shared.example`)];
  const rows = Array.from({ length: 500 }, (_, index) => JSON.stringify({ query: hosts[index % hosts.length], ts: ts + index, qtype: 1000 + Math.floor(index / 20),
    rcode: 0, _system_name: `sensor-${String(index).padStart(3, '0')}-${'y'.repeat(66)}` }));
  const replay = replayZeekDnsCohort(new TextEncoder().encode(rows.join('\n')), { hostnames: hosts, start: '2026-03-01T00:00:00Z', end: '2026-03-01T23:59:59Z' });
  const reopened = parseDnsExposureReplay(serialiseDnsExposureReplay(replay));
  let output = '';
  const input = { schema: CONTAINMENT_REHEARSAL_INPUT_SCHEMA, version: 1, caseExport: { version: CASE_SCHEMA_VERSION, cases: [record] }, caseId: record.id,
    selection: selection(record, hostRule, { exposure: reopened }) };
  const code = await runCli(['review-evidence', 'rehearsal.json', '--json'], { readArtifactInput: () => JSON.stringify(input), now: () => REVIEWED_AT,
    stdout: { write: (value: string) => { output += value; } }, stderr: { write: () => {} }, runUnifiedLookup: async () => { throw new Error('No collection'); } });
  assert.equal(code, 0);
  const exposure = JSON.parse(output).result.dnsExposure;
  assert.deepEqual(exposure.hostnames.map((item: { hostname: string; rows: number }) => [item.hostname, item.rows]), replay.sightings.map(item => [item.hostname, item.rows]));
  assert.equal(exposure.rowsExamined, 500);
});

test('rehearsals compare the same incident and protected inputs without printing either example', () => {
  const record = sharedHostCase();
  const rehearse = (control:ContainmentControl) => previewContainmentRehearsal(record, selection(record,control),REVIEWED_AT);
  const path = rehearse(pathRule), host = rehearse(hostRule);
  const changed = compareControls(path,host);
  assert.equal(changed.find(row => row.key === 'collateral')?.examples.length,1);
  assert.equal(changed.find(row => row.key === 'same')?.examples.length,1);
  assert.doesNotMatch(JSON.stringify(changed),/shared\.example|support|login|sha256/);
  const other = rehearse({...pathRule,value:'https://shared.example/log'});
  assert.equal(compareControls(path,other).find(row => row.key === 'lost')?.examples.length,1);
  const unknown = rehearse({...pathRule, httpsPathVisibility:'not_declared'});
  assert.equal(compareControls(host,unknown).find(row => row.key === 'unknown')?.examples.length,2);
  const different = previewContainmentRehearsal(record,selection(record,hostRule,{protectedReferences:[{label:'Other',reference:'other.example'}]}),REVIEWED_AT);
  assert.throws(() => compareControls(host,different));
});
