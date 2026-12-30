import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';

import { runDomainControlMonitor } from '../cli/domain-control-monitor.mts';
import { buildInvestigationPlan } from '../cli/investigation-plan.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { formatJsonDocument } from '../cli/formatters/json.mts';
import type { ClassifiedQuery } from '../lib/classify.mts';
import { buildDomainControlManifest, DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA } from '../lib/domain-control-manifest.mts';
import {
  DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA,
} from '../packages/contracts/domain-control-flight-recorder.mts';
import { DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA_LIFECYCLE } from '../packages/contracts/domain-control-flight-recorder-lifecycle.mts';
import { MAX_DOMAIN_CONTROL_MONITOR_INPUT_BYTES } from '../packages/contracts/domain-control-monitor.mts';

const NOW = '2026-08-05T04:00:00.000Z';

function manifest(domains = ['alpha.test', 'beta.test', 'gamma.test']) {
  return buildDomainControlManifest({
    schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA, version: 1, expiresAt: '2026-09-05T04:00:00.000Z',
    entries: domains.map((domain) => ({ domain, nameservers: [`ns1.${domain}`], ds: [], mx: [], caa: [], tlsIssuer: null, tlsSpkiSha256: null, registrarLock: 'required', renewalReviewAt: null, note: null })),
  }, NOW);
}

function result(domain: string) {
  return {
    diagnostics: { rdap: { status: 'success', observedAt: NOW }, whois: { status: 'unsupported' } },
    rdap: { parsed: { domain, registrar: { name: 'Example Registrar' }, statuses: ['clientTransferProhibited'], nameservers: [`ns1.${domain}`] } },
    whois: { parsed: {} }, availability: { dns: { status: 'success', records: { ns: [`ns1.${domain}`], mx: [], caa: [] }, delegation: { status: 'success', records: { ds: [] } } }, tls: { status: 'unsupported' }, http: { status: 'unavailable' }, pageIdentity: { status: 'unavailable' } },
  };
}

function policyManifest(configureNameservers = true) {
  return buildDomainControlManifest({
    schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA, version: 1, expiresAt: '2026-09-05T04:00:00.000Z',
    entries: [{ domain: 'alpha.test', nameservers: configureNameservers ? ['ns1.alpha.test'] : [],
      mx: ['10 mail.example'], ds: [], caa: [], tlsIssuer: null, tlsSpkiSha256: null,
      registrarLock: null, renewalReviewAt: null, note: null }],
  }, NOW);
}

function policyResult(rdapStatus = 'success', mx = 'mail.example', observedAt = NOW) {
  const source = result('alpha.test');
  return {
    ...source,
    diagnostics: { rdap: { status: rdapStatus, observedAt }, whois: { status: 'skipped' } },
    availability: { ...source.availability, dns: { ...source.availability.dns, observedAt,
      records: { ...source.availability.dns.records, mx: [{ priority: 10, exchange: mx }] } } },
  };
}

describe('CLI one-shot domain control monitor', () => {
  test('captures after collection and keeps source, capture and completion times distinct', async () => {
    const times = [NOW, '2026-08-05T04:01:00.000Z', '2026-08-05T04:02:00.000Z'];
    const source = result('alpha.test');
    source.diagnostics.rdap.observedAt = '2026-08-05T04:00:30.000Z';
    const report = await runDomainControlMonitor(JSON.stringify(manifest()), null, {
      executeLookup: async () => source, now: () => times.shift()!, limit: 1, concurrency: 1,
    });
    assert.equal(times.length, 0);
    assert.equal(report.generatedAt, '2026-08-05T04:02:00.000Z');
    assert.equal(report.observations[0]?.capturedAt, '2026-08-05T04:01:00.000Z');
    assert.equal(report.observations[0]?.fields.find((field) => field.id === 'registry_nameservers')?.observedAt, '2026-08-05T04:00:30.000Z');
    assert.equal(report.review.domains[0]?.comparisons.find((field) => field.field === 'nameservers')?.state, 'aligned');
    await assert.doesNotReject(() => runDomainControlMonitor(JSON.stringify(manifest()), JSON.stringify(report), {
      executeLookup: async () => source, now: () => '2026-08-06T04:00:00.000Z', limit: 1, concurrency: 1,
    }));
  });

  test('retains public checkpoints without upgrading their run time to a source time', async () => {
    const previous = readFileSync(new URL('./fixtures/domain-control-monitor-v1.json', import.meta.url), 'utf8');
    const passport = readFileSync(new URL('./fixtures/domain-control-manifest-v2.json', import.meta.url), 'utf8');
    const report = await runDomainControlMonitor(passport, previous, {
      executeLookup: async () => result('example.test'), now: () => '2026-08-21T00:00:00.000Z', limit: 1, concurrency: 1,
    });
    assert.equal(report.version, 3);
    assert.equal(report.flightRecorder.summary.observedChanges, 0);
    const priorEvents = report.flightRecorder.events.filter((event) => event.capturedAt === '2026-08-20T00:00:00.000Z');
    assert.equal(priorEvents.length, 13);
    assert.equal(priorEvents.every((event) => event.observedAt === null && event.state === 'partial'), true);
  });

  test('rejects an internally inconsistent source clock before collecting again', async () => {
    const first = await runDomainControlMonitor(JSON.stringify(manifest()), null, {
      executeLookup: async () => result('alpha.test'), now: () => NOW, limit: 1, concurrency: 1,
    });
    const forged = JSON.parse(JSON.stringify(first));
    forged.review.domains[0].comparisons.find((field: { field: string }) => field.field === 'nameservers').observedAt = '2026-08-05T03:00:00.000Z';
    let calls = 0;
    await assert.rejects(() => runDomainControlMonitor(JSON.stringify(manifest()), JSON.stringify(forged), {
      executeLookup: async () => { calls += 1; return result('alpha.test'); },
      now: () => '2026-08-06T04:00:00.000Z', limit: 1, concurrency: 1,
    }), /inconsistent with its observation projection/);
    assert.equal(calls, 0);
  });

  test('bounds concurrency and incorporates a prior checkpoint', async () => {
    let active = 0;
    let maximum = 0;
    const executeLookup = async (classified: ClassifiedQuery) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setImmediate(resolve));
      active -= 1;
      return result(classified.registrableDomain || 'example.test');
    };
    const first = await runDomainControlMonitor(JSON.stringify(manifest()), null, { executeLookup, now: () => NOW, limit: 2, concurrency: 2 });
    const second = await runDomainControlMonitor(JSON.stringify(manifest()), JSON.stringify(first), { executeLookup, now: () => '2026-08-06T04:00:00.000Z', limit: 2, concurrency: 2 });
    assert.ok(maximum <= 2);
    assert.equal(first.collection.requested, 2);
    assert.equal(first.collection.succeeded, 2);
    assert.equal(second.collection.succeeded, 2);
    assert.equal(second.collection.failed, 0);
    assert.deepEqual(second.observations.map(item => item.domain), ['alpha.test', 'beta.test']);
    assert.equal(second.flightRecorder.observationCount, 4);
    assert.equal(second.flightRecorder.summary.unexpectedChanges, 0);
  });

  test('a limited registration answer between checkpoints is neither a change nor a manifest result', async () => {
    const run = async (previous: unknown, now: string, registrar: string, lock: string, answer: object, diagnostic: object) => {
      const source = result('alpha.test');
      Object.assign(source.diagnostics.rdap, { observedAt: now }, diagnostic);
      Object.assign(source.rdap, answer);
      Object.assign(source.rdap.parsed, { registrar: { name: registrar }, statuses: [lock] });
      return runDomainControlMonitor(JSON.stringify(manifest(['alpha.test'])), previous ? JSON.stringify(previous) : null, {
        executeLookup: async () => source, now: () => now, limit: 1, concurrency: 1,
      });
    };
    const outcome = async (answer: object, diagnostic: object) => {
      const first = await run(null, NOW, 'First Registrar', 'clientTransferProhibited', {}, {});
      const second = await run(first, '2026-08-06T04:00:00.000Z', 'Next Registrar', 'ok', answer, diagnostic);
      return [second.flightRecorder.events.filter(event => event.kind === 'observed_change').map(event => event.field).sort(),
        second.review.domains[0]?.comparisons.find(field => field.field === 'registrarLock')?.state];
    };
    assert.deepEqual(await outcome({}, {}), [['registrar', 'registrar_lock'], 'drift']);
    for (const limit of [{ complete: false }, { truncated: true }, { status: 'partial' }]) {
      // WHOIS was not collected, so nothing replaces the limited answer.
      assert.deepEqual([await outcome(limit, {}), await outcome({}, limit)], [[[], 'unsupported'], [[], 'unsupported']], JSON.stringify(limit));
    }
  });

  test('routes collection through the injected lookup boundary', async () => {
    let stdout = '';
    let calls = 0;
    const code = await runCli(['monitor-once', '--limit', '1', '--concurrency', '1', '--json'], {
      stdout: { write(value) { stdout += value; } }, stderr: { write() {} }, now: () => NOW,
      readArtifactInput: async () => JSON.stringify(manifest()),
      runUnifiedLookup: async (classified) => { calls += 1; return result(classified.registrableDomain || 'example.test'); },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(calls, 1);
    const document = JSON.parse(stdout);
    assert.equal(document.schema, 'whoisleuth.cli.domain-control-monitor');
    const recheck = buildInvestigationPlan('post-change-verification', 'alpha.test', NOW)
      .steps.find((step) => step.id === 'recheck');
    assert.ok(recheck);
    assert.equal(recheck.command, 'monitor-once');
    assert.equal(recheck.produces, document.schema);
    assert.equal(document.review.schema, 'whoisleuth.domain-control-review');
    assert.notEqual(recheck.produces, document.review.schema);
    assert.equal(document.flightRecorder.schema, DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA);
    const edge = DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA_LIFECYCLE.metadata.consumerEdges
      .find((candidate) => candidate.id === 'domain-control-flight-recorder.cli-monitor-embedding');
    assert.equal(edge?.hookIds.includes('domain-control-flight-recorder.cli.monitor'), true);
    assert.equal(edge?.requestMode, 'explicit_bounded_passive_deep');
    assert.equal(edge?.retentionEffect, 'operator_controlled_output');
    const privacy = DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA_LIFECYCLE.metadata.privacyProfiles
      .find((profile) => profile.id === edge?.privacyProfileId);
    assert.equal(privacy?.sharingReview, 'required');
    assert.equal(privacy?.excludedCategories.includes('raw-upstream-payloads'), true);
  });

  test('resumes from a checkpoint whose CAA policy names no issuer', async () => {
    const source = JSON.stringify(buildDomainControlManifest({
      schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA, version: 2, expiresAt: '2026-09-05T04:00:00.000Z',
      entries: [{ domain: 'alpha.test', caa: ['0 issue ";"'] }],
    }, NOW));
    const run = (previous: string | null, now: string) => runDomainControlMonitor(source, previous, {
      executeLookup: async () => {
        const answer = result('alpha.test');
        return { ...answer, availability: { ...answer.availability, dns: { ...answer.availability.dns, observedAt: now,
          records: { ...answer.availability.dns.records, caa: [{ critical: 0, tag: 'issue', value: ';' }] } } } };
      }, now: () => now, limit: 1, concurrency: 1,
    });
    const first = await run(null, NOW);
    assert.equal(first.review.domains[0]?.comparisons.find((item) => item.field === 'caa')?.state, 'aligned');
    const second = await run(formatJsonDocument(first), '2026-08-06T04:00:00.000Z');
    assert.equal(second.flightRecorder.observationCount, 2);
    assert.equal(second.flightRecorder.summary.unexpectedChanges, 0);
  });

  test('limits reopenable JSON by its final escaped bytes, on one line where indentation does not fit', () => {
    const document = { text: 'é\u2028'.repeat(20), list: [1, 2, 3] };
    const indented = formatJsonDocument(document), compact = `${JSON.stringify(document).replaceAll('\u2028', '\\u2028')}\n`;
    const bytes = Buffer.byteLength(indented), compactBytes = Buffer.byteLength(compact);
    assert.ok(compactBytes < bytes);
    assert.equal(formatJsonDocument(document, bytes), indented);
    assert.equal(formatJsonDocument(document, bytes - 1), compact);
    assert.equal(formatJsonDocument(document, compactBytes), compact);
    assert.equal(formatJsonDocument(document, compactBytes - 1), null);
    assert.deepEqual(JSON.parse(compact), document);
  });

  test('writes a large checkpoint that the next run can read', async () => {
    const host = (index: number) => `${String(index).padStart(2, '0')}${'a'.repeat(61)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(50)}.test`;
    const list = (value: (index: number) => string) => Array.from({ length: 64 }, (_, index) => value(index));
    const records = {
      nameservers: list(host), ds: list((index) => `${index} 13 2 ${'ab'.repeat(512)}`), mx: list((index) => `${index} ${host(index)}`),
      caa: list((index) => `0 issue ca.example; account=${String(index).padStart(2, '0')}${'é'.repeat(474)}`),
    };
    const source = JSON.stringify(buildDomainControlManifest({
      schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA, version: 2, expiresAt: '2026-09-05T04:00:00.000Z',
      entries: Array.from({ length: 100 }, (_, index) => ({ domain: `domain${index}.test`, ...records })),
    }, NOW));
    const collect = async (previous: string | null, now: string) => {
      let stdout = '', stderr = '';
      const code = await runCli(['monitor-once', '--limit', '1', '--concurrency', '1', ...(previous ? ['--previous', 'earlier.json'] : []), '--json'], {
        stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => now,
        readArtifactInput: async () => source, readDiffInput: async () => previous!,
        runUnifiedLookup: async (classified) => result(classified.registrableDomain!),
      });
      assert.equal(code, EXIT_CODES.SUCCESS, stderr);
      return stdout;
    };
    const first = await collect(null, NOW);
    assert.ok(Buffer.byteLength(JSON.stringify(JSON.parse(first), null, 2)) > MAX_DOMAIN_CONTROL_MONITOR_INPUT_BYTES, 'indented, this checkpoint is too large to read');
    const second = JSON.parse(await collect(first, '2026-08-06T04:00:00.000Z'));
    assert.equal(second.flightRecorder.observationCount, 2);
  });

  test('rejects unsupported child monitoring targets before any collection starts', async () => {
    let calls = 0, stdout = '', stderr = '';
    const code = await runCli(['monitor-once', '--json'], {
      stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => NOW,
      readArtifactInput: async () => JSON.stringify(manifest(['alpha.test', 'login.alpha.test'])),
      runUnifiedLookup: async classified => { calls++; return result(classified.registrableDomain || 'alpha.test'); },
    });
    assert.equal(code, EXIT_CODES.USAGE, stderr);
    assert.equal(calls, 0);
    assert.equal(stdout, '');
    assert.ok(stderr.length > 0);
  });

  test('categorises a wrong-host collector response without inflating counts or corrupting a checkpoint', async () => {
    let stdout = '';
    const source = JSON.stringify(manifest(['alpha.test', 'beta.test']));
    assert.equal(await runCli(['monitor-once', '--json'], {
      stdout: { write(value) { stdout += value; } }, stderr: { write() {} }, now: () => NOW,
      readArtifactInput: async () => source,
      runUnifiedLookup: async classified => {
        const domain = classified.registrableDomain!;
        const response = result(domain);
        return domain === 'alpha.test' ? { ...response, availability: {
          ...response.availability, domain, observationHostname: 'login.alpha.test',
        } } : response;
      },
    }), EXIT_CODES.PARTIAL_FAILURE);
    const checkpoint = JSON.parse(stdout);
    assert.equal(checkpoint.collection.requested, 2);
    assert.equal(checkpoint.collection.succeeded, 1);
    assert.equal(checkpoint.collection.failed, 1);
    assert.deepEqual(checkpoint.observations.map((item: { domain: string }) => item.domain), ['beta.test']);
    const resumed = await runDomainControlMonitor(source, stdout, {
      executeLookup: async classified => result(classified.registrableDomain!),
      now: () => '2026-08-06T04:00:00.000Z', limit: 2, concurrency: 1,
    });
    assert.equal(resumed.collection.succeeded, 2);
    assert.equal(resumed.collection.failed, 0);
    assert.equal(resumed.flightRecorder.observationCount, 3);
  });

  test('preserves terminal, JUnit, quiet, prior-snapshot, and failure-policy paths', async () => {
    const previous = await runDomainControlMonitor(JSON.stringify(manifest()), null, {
      executeLookup: async (classified) => result(classified.registrableDomain || 'example.test'),
      now: () => NOW,
      limit: 1,
      concurrency: 1,
    });
    const outputs = [
      { argv: ['monitor-once', '--limit', '1', '--concurrency', '1', '--no-color'], match: /One-shot domain control review/iu },
      { argv: ['monitor-once', '--limit', '1', '--concurrency', '1', '--junit'], match: /<testsuite/u },
      { argv: ['monitor-once', '--limit', '1', '--concurrency', '1', '--quiet'], match: null },
    ] as const;
    for (const { argv, match } of outputs) {
      let stdout = '';
      const code = await runCli(argv, {
        stdout: { write(value) { stdout += value; } },
        stderr: { write() {} },
        now: () => '2026-08-06T04:00:00.000Z',
        readArtifactInput: async () => JSON.stringify(manifest()),
        runUnifiedLookup: async (classified) => result(classified.registrableDomain || 'example.test'),
      });
      assert.equal(code, EXIT_CODES.SUCCESS);
      if (match) assert.match(stdout, match);
      else assert.equal(stdout, '');
    }

    let previousRead = false;
    assert.equal(await runCli([
      'monitor-once', '--previous', 'previous.json', '--limit', '1', '--concurrency', '1', '--quiet',
    ], {
      stdout: { write() {} },
      stderr: { write() {} },
      now: () => '2026-08-06T04:00:00.000Z',
      readArtifactInput: async () => JSON.stringify(manifest()),
      readDiffInput: async () => { previousRead = true; return JSON.stringify(previous); },
      runUnifiedLookup: async (classified) => result(classified.registrableDomain || 'example.test'),
    }), EXIT_CODES.SUCCESS);
    assert.equal(previousRead, true);

    let policyNotice = '';
    assert.equal(await runCli([
      'monitor-once', '--limit', '2', '--concurrency', '1', '--fail-on', 'source-failure', '--quiet',
    ], {
      stdout: { write() {} },
      stderr: { write(value) { policyNotice += value; } },
      now: () => NOW,
      readArtifactInput: async () => JSON.stringify(manifest()),
      runUnifiedLookup: async (classified) => {
        const domain = classified.registrableDomain || 'example.test';
        if (domain === 'beta.test') throw new Error('Fixture collection failure');
        return result(domain);
      },
    }), EXIT_CODES.PARTIAL_FAILURE);
    assert.match(policyNotice, /source-failure/iu);
  });

  test('applies source-failure to fulfilled current lookups in JSON and quiet output', async () => {
    for (const status of ['error', 'partial']) {
      const quiet = status === 'partial';
      let stdout = '', stderr = '', calls = 0;
      const source = policyResult(status);
      const code = await runCli([
        'monitor-once', '--fail-on', quiet ? 'source-failure,inconclusive' : 'source-failure', quiet ? '--quiet' : '--json',
      ], {
        stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => NOW,
        readArtifactInput: async () => JSON.stringify(policyManifest()),
        runUnifiedLookup: async () => { calls++; return { ...source, diagnostics: {
          ...source.diagnostics, network: { status: 'partial', error: 'private source detail' },
        } }; },
      });
      assert.equal(code, EXIT_CODES.PARTIAL_FAILURE, `${status}: ${stderr}`);
      assert.equal(calls, 1, 'policy evaluation must not repeat collection');
      assert.match(stderr, /source-failure/u);
      if (quiet) assert.match(stderr, /inconclusive/u);
      else assert.doesNotMatch(stderr, /inconclusive/u);
      assert.doesNotMatch(stdout + stderr, /private source detail/u);
      if (quiet) assert.equal(stdout, '');
      else {
        const document = JSON.parse(stdout);
        assert.equal(document.collection.succeeded, 1);
        assert.equal(document.collection.failed, 0, 'constituent failures are not rejected Lookups');
        assert.equal(Object.hasOwn(document, 'diagnostics'), false);
        assert.equal(Object.hasOwn(document.collection, 'sourceFailures'), false);
      }
    }
  });

  test('inconclusive matches unavailable nameservers with either aligned or drifting MX', async () => {
    for (const mx of ['mail.example', 'different-mail.example']) {
      let stdout = '', stderr = '';
      const code = await runCli(['monitor-once', '--fail-on', 'inconclusive', '--json'], {
        stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => NOW,
        readArtifactInput: async () => JSON.stringify(policyManifest()),
        runUnifiedLookup: async () => policyResult('unavailable', mx),
      });
      const document = JSON.parse(stdout);
      const mismatch = mx !== 'mail.example';
      assert.equal(document.review.state, mismatch ? 'drift' : 'partial');
      assert.equal(document.review.domains[0].comparisons.find((item: { field: string }) => item.field === 'nameservers').state, 'unavailable');
      assert.equal(document.review.domains[0].comparisons.find((item: { field: string }) => item.field === 'mx').state, mismatch ? 'drift' : 'aligned');
      assert.equal(document.flightRecorder.summary.unexpectedChanges, 0);
      assert.equal(code, EXIT_CODES.PARTIAL_FAILURE, `${mx}: ${stderr}`);
      assert.match(stderr, /inconclusive/u);
      assert.doesNotMatch(stderr, /source-failure|material-drift/u, 'unselected policies remain independent');
    }
  });

  test('distinguishes healthy, unconfigured and unsupported requested comparisons', async () => {
    for (const [status, configured, inconclusive] of [
      ['success', true, false], ['unsupported', false, false], ['unsupported', true, true],
    ] as const) {
      let stdout = '', stderr = '';
      const source = policyResult(status);
      const code = await runCli(['monitor-once', '--fail-on', 'source-failure,inconclusive', '--json'], {
        stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => NOW,
        readArtifactInput: async () => JSON.stringify(policyManifest(configured)),
        runUnifiedLookup: async () => ({ ...source, diagnostics: { ...source.diagnostics,
          network: { status: 'skipped' }, availability: { status: 'success' },
        } }),
      });
      const document = JSON.parse(stdout);
      assert.equal(document.review.state, inconclusive ? 'partial' : 'aligned');
      assert.equal(document.review.domains[0].comparisons.find((item: { field: string }) => item.field === 'nameservers').state,
        !configured ? 'not_configured' : inconclusive ? 'unsupported' : 'aligned');
      assert.equal(code, inconclusive ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS, stderr);
      assert.doesNotMatch(stderr, /source-failure/u);
      if (inconclusive) assert.match(stderr, /inconclusive/u);
      else assert.doesNotMatch(stderr, /Failure policy matched/u);
    }
  });

  test('uses current evidence only and preserves no-policy behaviour', async () => {
    const previous = await runDomainControlMonitor(JSON.stringify(policyManifest()), null, {
      executeLookup: async () => policyResult('error'), now: () => NOW, limit: 1, concurrency: 1,
    });
    assert.equal(previous.observations[0]?.fields.find(field => field.id === 'registry_nameservers')?.state, 'unavailable');
    let stdout = '', stderr = '', calls = 0;
    const currentAt = '2026-08-05T05:00:00.000Z';
    assert.equal(await runCli([
      'monitor-once', '--previous', 'previous.json', '--fail-on', 'source-failure,inconclusive,material-drift', '--json',
    ], {
      stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => currentAt,
      readArtifactInput: async () => JSON.stringify(policyManifest()), readDiffInput: async () => JSON.stringify(previous),
      runUnifiedLookup: async () => { calls++; return policyResult('success', 'mail.example', currentAt); },
    }), EXIT_CODES.SUCCESS, stderr);
    const document = JSON.parse(stdout);
    assert.equal(calls, 1);
    assert.equal(document.flightRecorder.observationCount, 2);
    assert.ok(document.flightRecorder.events.some((event: { capturedAt: string; state: string }) =>
      event.capturedAt === NOW && event.state === 'partial'), 'historical missing evidence must remain in the flight recorder');
    assert.equal(document.review.state, 'aligned');
    assert.doesNotMatch(stderr, /Failure policy matched/u);

    stdout = ''; stderr = '';
    assert.equal(await runCli(['monitor-once', '--json'], {
      stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => NOW,
      readArtifactInput: async () => JSON.stringify(policyManifest()),
      runUnifiedLookup: async () => policyResult('error', 'different-mail.example'),
    }), EXIT_CODES.SUCCESS, stderr);
    assert.equal(JSON.parse(stdout).review.state, 'drift');
    assert.doesNotMatch(stderr, /Failure policy matched/u);
  });

  test('propagates cancellation and stops admitting monitor lookups', async () => {
    const controller = new AbortController();
    let calls = 0;
    await assert.rejects(
      () => runDomainControlMonitor(JSON.stringify(manifest()), null, {
        executeLookup: async () => {
          calls += 1;
          controller.abort(new DOMException('Cancelled', 'AbortError'));
          return result('example.test');
        },
        now: () => NOW,
        limit: 3,
        concurrency: 1,
        signal: controller.signal,
      }),
      { name: 'AbortError' },
    );
    assert.equal(calls, 1);
  });

  test('rejects structurally unsafe manifest and previous JSON before collection', async () => {
    let calls = 0;
    const executeLookup = async () => {
      calls += 1;
      return result('example.test');
    };
    const deep = `${'{"nested":'.repeat(49)}null${'}'.repeat(49)}`;
    await assert.rejects(
      () => runDomainControlMonitor(deep, null, { executeLookup, now: () => NOW, limit: 1, concurrency: 1 }),
      /Domain-control manifest.*nesting limit/u,
    );
    await assert.rejects(
      () => runDomainControlMonitor(JSON.stringify(manifest()), deep, { executeLookup, now: () => NOW, limit: 1, concurrency: 1 }),
      /Previous monitor snapshot.*nesting limit/u,
    );
    await assert.rejects(
      () => runDomainControlMonitor('{"schema":"first","schema":"second"}', null, { executeLookup, now: () => NOW, limit: 1, concurrency: 1 }),
      /Domain-control manifest.*duplicate object key/u,
    );
    await assert.rejects(
      () => runDomainControlMonitor('{"__proto__":{"state":"forged"}}', null, { executeLookup, now: () => NOW, limit: 1, concurrency: 1 }),
      /Domain-control manifest.*unsafe object key/u,
    );
    await assert.rejects(
      () => runDomainControlMonitor(JSON.stringify(manifest()), '', { executeLookup, now: () => NOW, limit: 1, concurrency: 1 }),
      /Previous monitor snapshot must be valid JSON/u,
    );
    await assert.rejects(
      () => runDomainControlMonitor(' '.repeat(MAX_DOMAIN_CONTROL_MONITOR_INPUT_BYTES + 1), null, { executeLookup, now: () => NOW, limit: 1, concurrency: 1 }),
      /Domain-control manifest exceeds the .*byte limit/u,
    );
    assert.equal(calls, 0);
  });

  test('rejects invalid direct action bounds and expired manifests before collection', async () => {
    let calls = 0;
    const executeLookup = async () => {
      calls += 1;
      return result('example.test');
    };
    for (const options of [
      { limit: 0, concurrency: 1 },
      { limit: 21, concurrency: 1 },
      { limit: 1, concurrency: 0 },
      { limit: 1, concurrency: 4 },
    ]) {
      await assert.rejects(
        () => runDomainControlMonitor(JSON.stringify(manifest()), null, {
          executeLookup,
          now: () => NOW,
          ...options,
        }),
        /monitor (?:limit|concurrency) must be from/iu,
      );
    }

    await assert.rejects(
      () => runDomainControlMonitor(JSON.stringify(manifest()), null, {
        executeLookup,
        now: () => '2026-09-05T04:00:00.000Z',
        limit: 1,
        concurrency: 1,
      }),
      /unexpired manifest/iu,
    );
    await assert.rejects(
      () => runDomainControlMonitor(JSON.stringify(manifest()), null, {
        executeLookup,
        now: () => 'not-a-timestamp',
        limit: 1,
        concurrency: 1,
      }),
      /valid ISO 8601 timestamp/iu,
    );
    assert.equal(calls, 0);
  });
});
