import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../cli/runner.mts';
import {
  buildDefensiveIndicatorExport,
  isDefensiveIndicatorCandidate,
  MAX_DEFENSIVE_INDICATOR_INPUTS,
  MAX_DEFENSIVE_INDICATORS,
} from '../frontend/src/lib/analysis/defensive-indicator-export.ts';

const NOW = '2026-07-14T08:00:00.000Z';

function result(domain: string, overrides: Record<string, unknown> = {}) {
  return {
    domain,
    availability: 'registered',
    risk: 80,
    trusted: null,
    status: 'complete',
    profileContext: {
      sourceState: 'ready',
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: '',
    },
    ...overrides,
  };
}

test('candidate eligibility requires a high-risk, registered, untrusted domain', () => {
  assert.equal(isDefensiveIndicatorCandidate(result('candidate.invalid')), true);
  assert.equal(isDefensiveIndicatorCandidate(result('candidate.invalid', { risk: 69 })), false);
  assert.equal(isDefensiveIndicatorCandidate(result('candidate.invalid', { availability: 'available' })), false);
  assert.equal(isDefensiveIndicatorCandidate(result('candidate.invalid', { trusted: 'official' })), false);
  assert.equal(isDefensiveIndicatorCandidate(result('candidate.invalid', { status: 'error' })), false);
  assert.equal(isDefensiveIndicatorCandidate(result('not a domain')), false);
});

test('domain-list export is deterministic, deduplicated, and warns about false positives', () => {
  const exported = buildDefensiveIndicatorExport([
    result('Z.invalid'), result('a.invalid'), result('A.INVALID'), result('safe.invalid', { trusted: 'allowlisted' }),
  ], { generatedAt: NOW });
  assert.equal(exported.format, 'domains');
  assert.deepEqual(exported.domains, ['a.invalid', 'z.invalid']);
  assert.match(exported.content, /Review before use\. Heuristic findings can include false positives\./);
  assert.match(exported.content, /\na\.invalid\nz\.invalid\n$/);
  assert.equal(exported.filename, 'whoisleuth-defensive-domains-2026-07-14.txt');
});

test('hosts format emits inert local sink mappings', () => {
  const exported = buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'hosts', generatedAt: NOW });
  assert.match(exported.content, /0\.0\.0\.0 candidate\.invalid\n$/);
  assert.doesNotMatch(exported.content, /https?:\/\//);
});

test('dnsmasq format emits one bounded address rule per domain', () => {
  const exported = buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'dnsmasq', generatedAt: NOW });
  assert.match(exported.content, /address=\/candidate\.invalid\/0\.0\.0\.0\n$/);
});

test('RPZ format uses policy-zone-relative owners, excludes wildcard coverage by default, and uses a valid 32-bit serial', () => {
  const exported = buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'rpz', generatedAt: NOW });
  assert.match(exported.content, /@ IN SOA localhost\. root\.localhost\. \((\d+) 60 60 60 60\)/);
  const serial = Number(exported.content.match(/\((\d+) 60/)?.[1]);
  assert.ok(Number.isSafeInteger(serial) && serial >= 0 && serial <= 0xffffffff);
  assert.match(exported.content, /\ncandidate\.invalid CNAME \.\n/u);
  assert.doesNotMatch(exported.content, /\ncandidate\.invalid\. CNAME/u);
  assert.doesNotMatch(exported.content, /\*\.candidate\.invalid CNAME \./);
  const owner = exported.content.split('\n').find((line) => line.endsWith(' CNAME .'))?.split(' ', 1)[0];
  assert.equal(`${owner}.policy.example.test`, 'candidate.invalid.policy.example.test');
  assert.equal(exported.filename, 'whoisleuth-defensive-domains-2026-07-14.zone');
});

test('RPZ wildcard coverage requires an explicit opt-in and is recorded in the manifest and rollback', () => {
  const exported = buildDefensiveIndicatorExport([result('candidate.invalid')], {
    format: 'rpz',
    generatedAt: NOW,
    includeWildcards: true,
  });
  assert.match(exported.content, /\*\.candidate\.invalid CNAME \./);
  assert.equal(JSON.parse(exported.manifestContent).includeWildcards, true);
  assert.equal(JSON.parse(exported.rollbackContent).removes[0].includeWildcard, true);
});

test('riskScore is accepted as the stored-score field when risk is absent', () => {
  const exported = buildDefensiveIndicatorExport([result('stored.invalid', { risk: undefined, riskScore: 70 })], { generatedAt: NOW });
  assert.deepEqual(exported.domains, ['stored.invalid']);
});

test('profile-context-unavailable rows are explicitly excluded before indicator eligibility', () => {
  const exported = buildDefensiveIndicatorExport([
    result('unavailable.invalid', {
      profileContext: {
        sourceState: 'unavailable',
        activeProfileId: null,
        profileUpdatedAt: null,
        limitation: 'Local profile context is unavailable.',
      },
    }),
  ], { generatedAt: NOW, selectedDomains: ['unavailable.invalid'] });
  assert.deepEqual(exported.domains, []);
  assert.deepEqual(exported.exclusions, [
    { domain: 'unavailable.invalid', reason: 'profile_context_unavailable' },
  ]);
});

test('invalid format and timestamp inputs fall back without entering output text', () => {
  const exported = buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'not-real', generatedAt: 'bad\nvalue' });
  assert.equal(exported.format, 'domains');
  assert.doesNotMatch(exported.content, /bad\nvalue/);
  assert.ok(Number.isFinite(Date.parse(exported.generatedAt)));
});

test('input traversal and retained output are bounded with explicit truncation', () => {
  const records = Array.from({ length: MAX_DEFENSIVE_INDICATOR_INPUTS + 1 }, (_, index) => result(`item-${index}.invalid`));
  const exported = buildDefensiveIndicatorExport(records, { generatedAt: NOW });
  assert.equal(exported.domains.length, MAX_DEFENSIVE_INDICATORS);
  assert.equal(exported.truncated, true);
});

test('empty exports remain reviewable and syntactically complete', () => {
  const exported = buildDefensiveIndicatorExport([], { format: 'hosts', generatedAt: NOW });
  assert.deepEqual(exported.domains, []);
  assert.match(exported.content, /0 high-risk registered domains/);
  assert.ok(exported.content.endsWith('\n'));
});

test('reviewed export requires explicit selection and an analyst disposition when selection is supplied', () => {
  const records = [
    result('reviewed.invalid', { analystDisposition: 'suspicious' }),
    result('unreviewed.invalid', { analystDisposition: 'unreviewed' }),
    result('official.invalid', { analystDisposition: 'confirmed_abuse' }),
    result('allowed.invalid', { analystDisposition: 'confirmed_abuse' }),
  ];
  const exported = buildDefensiveIndicatorExport(records, {
    generatedAt: NOW,
    selectedDomains: records.map((item) => item.domain),
    officialDomains: ['official.invalid'],
    allowlistedDomains: ['allowed.invalid'],
  });
  assert.deepEqual(exported.domains, ['reviewed.invalid']);
  assert.equal(exported.explicitSelection, true);
  assert.deepEqual(exported.exclusions, [
    { domain: 'allowed.invalid', reason: 'allowlisted_domain' },
    { domain: 'official.invalid', reason: 'official_domain' },
    { domain: 'unreviewed.invalid', reason: 'unreviewed_disposition' },
  ]);
  const manifest = JSON.parse(exported.manifestContent);
  assert.equal(manifest.reviewRequired, true);
  assert.equal(manifest.entries[0].disposition, 'suspicious');
  assert.equal(manifest.entries[0].expiresAt, exported.expiresAt);
});

test('rejects non-array input rather than traversing arbitrary objects', () => {
  assert.throws(() => buildDefensiveIndicatorExport({}), /requires an array/);
});

test('descendant rules cannot cover protected hosts in the selected Brand inventory', () => {
  const domains = ['shop.example', 'help.shop.example', 'other.example'];
  const rows = domains.map(domain => result(domain, { analystDisposition: 'suspicious' }));
  const options = { generatedAt: NOW, selectedDomains: domains, approvedPartnerDomains: ['status.help.shop.example', 'notother.example'] };
  for (const format of ['dnsmasq', 'rpz']) {
    const wide = buildDefensiveIndicatorExport(rows, { ...options, format, includeWildcards: true });
    assert.deepEqual(wide.domains, ['other.example']);
    assert.deepEqual(wide.scopeOverlaps.map(({ domain, hostname }) => [domain, hostname]), [
      ['help.shop.example', 'status.help.shop.example'], ['shop.example', 'status.help.shop.example'],
    ]);
    assert.deepEqual(JSON.parse(wide.rollbackContent).removes.map(({ domain }: { domain: string }) => domain), ['other.example']);
    assert.doesNotMatch(wide.content + wide.manifestContent + wide.rollbackContent, /status\.help\.shop\.example/u);
  }
  for (const format of ['hosts', 'rpz']) {
    assert.deepEqual(buildDefensiveIndicatorExport(rows, { ...options, format }).domains, [...domains].sort());
  }
});
test('offline impact checks the emitted rule against exact and descendant inventory hosts', async context => {
  const rule = buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'dnsmasq', generatedAt: NOW });
  const directory = await mkdtemp(join(tmpdir(), 'dns-rule-impact-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const rules = join(directory, 'rules.txt'), inventory = join(directory, 'inventory.json');
  await writeFile(rules, rule.content);
  await writeFile(inventory, JSON.stringify([
    { hostname: 'candidate.invalid', role: 'Application' },
    { hostname: 'status.candidate.invalid', role: 'Status page' },
    { hostname: 'notcandidate.invalid', role: 'Different service' },
  ]));
  let stdout = '', stderr = '';
  const deps = { stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } },
    runUnifiedLookup: () => { throw new Error('Impact review must not request a lookup.'); } };
  const args = ['indicator-set', 'impact', rules, '--inventory', inventory, '--json'];
  assert.equal(await runCli(args, deps), 0, stderr);
  const report = JSON.parse(stdout);
  assert.equal(report.inventory, 3);
  assert.deepEqual(report.matches, [
    { hostname: 'candidate.invalid', role: 'Application', rule: 'address=/candidate.invalid/0.0.0.0' },
    { hostname: 'status.candidate.invalid', role: 'Status page', rule: 'address=/candidate.invalid/0.0.0.0' },
  ]);
  for (const includeWildcards of [false, true]) {
    const rpz = buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'rpz', includeWildcards, generatedAt: NOW });
    await writeFile(rules, rpz.content);
    stdout = '';
    assert.equal(await runCli(args, deps), 0, stderr);
    assert.deepEqual(JSON.parse(stdout).matches.map(({ hostname }: { hostname: string }) => hostname),
      includeWildcards ? ['candidate.invalid', 'status.candidate.invalid'] : ['candidate.invalid']);
  }
  await writeFile(rules, buildDefensiveIndicatorExport([result('candidate.invalid')], { format: 'rpz', generatedAt: NOW }).content + '$INCLUDE other.zone\n');
  stdout = '';
  assert.equal(await runCli(args, deps), 2);
  assert.equal(stdout, '');
  await writeFile(rules, 'address=/#/0.0.0.0');
  stdout = '';
  assert.equal(await runCli(args, deps), 2);
  assert.equal(stdout, '');
});

test('offline impact compares bounded earlier and proposed rules against the same inventory', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'dns-rule-delta-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const previous = join(directory, 'previous.txt'), proposed = join(directory, 'proposed.zone'), inventory = join(directory, 'inventory.json');
  const rules = (domains: string[], format: 'dnsmasq' | 'rpz') => buildDefensiveIndicatorExport(domains.map(domain => result(domain)), { format, generatedAt: NOW }).content;
  await writeFile(previous, rules(['old.example.test', 'keep.example.test'], 'dnsmasq'));
  await writeFile(proposed, rules(['new.example.test', 'status.keep.example.test'], 'rpz'));
  await writeFile(inventory, JSON.stringify(['status.old.example.test', 'new.example.test', 'status.keep.example.test', 'notold.example.test']
    .map(hostname => ({ hostname, role: 'Selected service' }))));
  let stdout = '', stderr = '';
  const deps = { stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } },
    runUnifiedLookup: () => { throw new Error('Rule comparison must not request a lookup.'); } };
  const args = ['indicator-set', 'impact', proposed, '--previous', previous, '--inventory', inventory];
  assert.equal(await runCli([...args, '--json'], deps), 0, stderr);
  const delta = JSON.parse(stdout);
  assert.deepEqual(delta.newlyCovered, [{ hostname: 'new.example.test', role: 'Selected service', rule: 'new.example.test CNAME .' }]);
  assert.deepEqual(delta.noLongerCovered, [{ hostname: 'status.old.example.test', role: 'Selected service', rule: 'address=/old.example.test/0.0.0.0' }]);
  assert.deepEqual([delta.previousRules, delta.proposedRules, delta.inventory, delta.stillCovered, delta.stillUncovered], [2, 2, 4, 1, 1]);
  stdout = '';
  assert.equal(await runCli(args, deps), 0, stderr);
  assert.match(stdout, /Newly covered: 1[\s\S]*new\.example\.test[\s\S]*No longer covered: 1[\s\S]*status\.old\.example\.test/u);
  await writeFile(proposed, rules([], 'rpz'));
  stdout = '';
  assert.equal(await runCli([...args, '--json'], deps), 0, stderr);
  assert.equal(JSON.parse(stdout).noLongerCovered.length, 2);
  for (const content of ['', '$TTL 60\n', 'address=/#/0.0.0.0']) {
    await writeFile(proposed, content);
    stdout = '';
    assert.notEqual(await runCli([...args, '--json'], deps), 0);
    assert.equal(stdout, '');
  }
  assert.equal(await runCli(['indicator-set', 'inspect', proposed, '--previous', previous], deps), 2);
});
