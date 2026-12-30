import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { runUnifiedLookup } from '../lib/lookup.mts';
import { prepareLookupHttpOperation } from '../lib/lookup-http-operation.mts';
import { collectSecurityTxt } from '../lib/security-txt.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { buildLookupReadableReport } from '../lib/lookup-readable-report.mts';
import { buildLookupKeyFacts } from '../lib/lookup-key-facts.mts';
import { buildLookupEvidenceScope } from '../frontend/src/lib/analysis/lookup-evidence-scope.ts';
import { buildLookupEvidenceReport } from '../lib/evidence-report.mts';
import { formatTerminalLookup } from '../cli/formatters/terminal-lookup.mts';
import { buildCliLookupBrief } from '../cli/lookup-brief.mts';
import { buildCliLookupDocument, parseSavedLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { savedLookupStamps } from '../cli/formatters/lookup-reading.mts';
import { domainControlObservationFromSavedLookup } from '../cli/domain-control-observations.mts';
import { projectSavedLookupDnsChangeObservation } from '../packages/investigation/dns-change-verification.mts';
import { REGISTRAR_STANDING_CATALOGUE } from '../lib/generated/registrar-standing-catalogue.mts';
import { REGISTRAR_STANDING_MAX_AGE_DAYS } from '../lib/registrar-standing-catalogue-contract.mts';
import { createLookupHttpResponse, createLookupViewModel, parseCompactLookupHttpResponse, parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import type { ClassifiedQuery, IpQuery } from '../lib/classify.mts';
import { recordValue, requiredValue } from './value-assertions.mts';
import { deferred } from './deferred.mts';
import { buildWhoisChainUncached } from '../lib/whois.mts';
import { fetchRdapFromBases, parseRdap } from '../lib/rdap.mts';
import { validateLookupEvidenceArtifactStructure } from '../cli/artifact-validation/lookup-evidence.mts';
import { compareRecoveryPublications, recoveryPublication } from '../lib/registration-recovery.mts';
import { resolveRegistrarIanaId } from '../lib/registrar-standing-contract.mts';
import { parseLookupEvidenceReplay } from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { lookupStrictExitFindings } from '../cli/strict-exit.mts';
import type { LookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { lookupCollectionReceiptReview } from '../packages/evidence/lookup-collection-review.mts';
import { lookupReceiptDiagnosticStates } from '../lib/lookup-progress.mts';
import { buildLookupRouteAnalysis } from '../frontend/src/lib/analysis/lookup-route-analysis.ts';
import { buildLookupLifecycleDates } from '../frontend/src/lib/analysis/lookup-lifecycle-display.ts';
import { buildLookupCheckpointFacts } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { originalSourceRefreshFacts } from '../frontend/src/lib/analysis/lookup-source-observation.ts';
import { normalizeBulkScanResult } from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { bulkCaseInput } from '../frontend/src/lib/controllers/bulk-case-actions.ts';
import { createCase } from '../packages/cases/case-model.mts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';

type LookupResult = Awaited<ReturnType<typeof runUnifiedLookup>>;
type FullLookupResult = Extract<LookupResult, { rdap: unknown }>;
type AvailabilityFixtureOptions = {
  observationHostname?: string;
  featurePolicy?: unknown;
  includeCredentialSurfaceProfile?: boolean;
  includePublicationMetadata?: boolean;
  includeDeliveryMetadata?: boolean;
  includeExtendedDnsContext?: boolean;
  includeInheritedCaa?: boolean;
  includeSecurityPosture?: boolean;
  includeStructuredDataIdentity?: boolean;
  includeTechnologyProfile?: boolean;
  rdapRecordPromise: Promise<unknown>;
  whoisChainPromise: Promise<unknown>;
};

async function runFullLookup(query: ClassifiedQuery, options: unknown): Promise<FullLookupResult> {
  const result = await runUnifiedLookup(
    query,
    options as Parameters<typeof runUnifiedLookup>[1],
  );
  assert.ok('rdap' in result, 'expected the non-compact lookup contract');
  return result as FullLookupResult;
}

async function runCompactLookup(query: ClassifiedQuery, options: unknown): Promise<LookupResult> {
  const result = await runUnifiedLookup(
    query,
    options as Parameters<typeof runUnifiedLookup>[1],
  );
  assert.equal('rdap' in result, false, 'expected the compact lookup contract');
  return result;
}

async function compactHttpLookup(target: string, collectors: { featurePolicy: ReturnType<typeof networkFeaturePolicy> }, fast = false) {
  const operation = prepareLookupHttpOperation({
    params: new URLSearchParams({ q: target, compact: '1', fast: fast ? '1' : '0' }),
    method: 'GET', featurePolicy: collectors.featurePolicy,
  });
  assert.ok(operation.ok);
  return operation.run({
    createLookupHttpResponse,
    runUnifiedLookup: (query, options) => runCompactLookup(query, { ...options, ...collectors }),
  }, new AbortController().signal);
}

function successfulRdap(result: FullLookupResult) {
  const rdap = result.rdap;
  assert.ok('parsed' in rdap && rdap.parsed, 'expected a successful RDAP result');
  return rdap;
}

function failedRdap(result: FullLookupResult) {
  const rdap = result.rdap;
  assert.ok('error' in rdap && typeof rdap.error === 'string', 'expected a failed RDAP result');
  return rdap;
}

function skippedRdap(result: FullLookupResult) {
  const rdap = result.rdap;
  assert.ok('skipped' in rdap && rdap.skipped === true, 'expected an explicitly skipped RDAP result');
  return rdap;
}

function registrarRdapResult(result: FullLookupResult) {
  const rdap = successfulRdap(result);
  assert.ok('registrarRdap' in rdap && rdap.registrarRdap, 'expected a registrar RDAP result');
  return rdap.registrarRdap;
}

const classifiedDomain: Extract<ClassifiedQuery, { type: 'domain' }> = {
  type: 'domain',
  value: 'example.com',
  inputHostname: 'login.example.com',
  registrableDomain: 'example.com',
  isSubdomain: true,
};

describe('runUnifiedLookup', () => {
  test('incremental RDAP settlement agrees with enabled unsupported and disabled final diagnostics', async () => {
    for (const disabled of [false, true]) {
      let calls = 0;
      const settlements: Array<{source: string; state: string}> = [];
      const result = await runFullLookup(classifiedDomain, {
        featurePolicy: networkFeaturePolicy(disabled ? { WHOISLEUTH_DISABLE_RDAP: '1' } : {}),
        fetchRdapRecord: async () => { calls++; return null; },
        buildWhoisChain: async () => [],
        checkDomainAvailability: async () => ({state: 'unknown', confidence: 'low'}),
        onSourceSettled: (value: {source: string; state: string}) => settlements.push(value),
      });
      assert.equal(calls, disabled ? 0 : 1);
      assert.equal(result.diagnostics.rdap.status, disabled ? 'disabled' : 'unsupported');
      assert.equal(settlements.find(row => row.source === 'rdap')?.state, disabled ? 'skipped' : 'unsupported');
    }
  });
  test('bounds availability failure detail while preserving the unknown result and failure diagnostic', async () => {
    for (const failure of [new Error(`Collector\n\u0000failed ${'x'.repeat(500)}`), null, { message: '\n\t' }]) {
      const result = await runFullLookup(classifiedDomain, {
        fast: true,
        fetchRdapRecord: async () => null,
        checkDomainAvailability: async () => { throw failure; },
      });
      assert.equal(result.availability.state, 'unknown');
      assert.equal(result.availability.confidence, 'low');
      assert.equal(result.diagnostics.availability.status, 'error');
      const detail = result.availability.detail;
      assert.equal(typeof detail, 'string');
      assert.ok(String(detail).length <= 240);
      assert.doesNotMatch(String(detail), /[\u0000-\u001f\u007f]/u);
      if (failure instanceof Error) assert.match(String(detail), /^Collector failed x/u);
      else assert.equal(detail, 'Availability lookup failed');
    }
  });
  test('cancellation during one collector cannot start another queued collector', async () => {
    const controller = new AbortController(); let laterCalls = 0;
    const running = runUnifiedLookup(classifiedDomain, {
      signal: controller.signal, waitForStartedCollectors: true,
      fetchRdapRecord: async () => { controller.abort(); return null; },
      buildWhoisChain: async () => { laterCalls++; return []; },
      checkDomainAvailability: async () => { laterCalls++; return { state: 'unknown', confidence: 'low', detail: 'Fixture source' }; },
    });
    await assert.rejects(running, { name: 'AbortError' });
    assert.equal(laterCalls, 0);
  });
  test('an HTTP lease drains started collectors after cancellation without starting dependent enrichment', async () => {
    const started = deferred<void>();
    const drained = deferred<null>();
    const controller = new AbortController();
    let complete = false;
    let dependentCalls = 0;
    const running = runUnifiedLookup(classifiedDomain, {
      signal: controller.signal, waitForStartedCollectors: true,
      fetchRdapRecord: async () => { started.resolve(); return drained.promise; },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => { await drained.promise; return { state: 'unknown', confidence: 'low', detail: 'Fixture source' }; },
      collectObservedNetworkContext: async () => { dependentCalls++; throw new Error('Must not start'); },
    }).finally(() => { complete = true; });
    const rejected = assert.rejects(running, { name: 'AbortError' });
    await started.promise; controller.abort();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(complete, false);
    assert.equal(dependentCalls, 0);
    drained.resolve(null);
    await rejected;
    assert.equal(dependentCalls, 0);
  });
  test('cancellation reaches the started disclosure transport while the HTTP lease drains', async () => {
    const transport = deferred<AbortSignal>();
    const drained = deferred<void>();
    const controller = new AbortController();
    let completed = false;
    const running = runUnifiedLookup(classifiedDomain, {
      signal: controller.signal, waitForStartedCollectors: true, securityTxt: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'unknown', confidence: 'low', detail: 'Fixture source' }),
      collectSecurityTxt: (hostname, options) => collectSecurityTxt(hostname, {
        ...options,
        fetchDetailed: async (_url, request) => {
          assert.ok(request?.signal);
          transport.resolve(request.signal);
          await drained.promise;
          request.signal.throwIfAborted();
          throw new Error('The fixture transport should be cancelled');
        },
      }),
    }).finally(() => { completed = true; });
    const rejected = assert.rejects(running, { name: 'AbortError' });
    const signal = await transport.promise;
    controller.abort();
    try {
      assert.equal(signal.aborted, true);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(completed, false);
    } finally {
      drained.resolve();
      await rejected;
    }
  });
  test('fast compact cancellation reaches registry collection and cannot return an incomplete observation', async () => {
    const started = deferred<void>();
    const controller = new AbortController();
    let availabilitySignal: AbortSignal | undefined;
    const running = runUnifiedLookup(classifiedDomain, {
      fast: true, compact: true, signal: controller.signal,
      fetchRdapRecord: async (_type, _value, options) => {
        assert.equal(options?.signal, controller.signal);
        started.resolve();
        return new Promise(() => {});
      },
      checkDomainAvailability: async (_domain, options) => {
        availabilitySignal = options?.signal;
        await options?.rdapRecordPromise;
        throw new Error('Cancelled registry work must not yield availability.');
      },
    });
    await started.promise;
    controller.abort();
    await assert.rejects(running, { name: 'AbortError' });
    assert.equal(availabilitySignal, controller.signal);
  });
  test('passes an explicit bounded DNS resolver selection into domain evidence collection', async () => {
    let capturedResolveNs: unknown = null;
    let capturedDnsResolverKeys: string[] = [];
    const result = await runCompactLookup(classifiedDomain, {
      fast: true,
      compact: true,
      dnsResolverServers: ['8.8.8.8'],
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions & {
        dnsResolvers?: Record<string, unknown>;
        resolveNs?: unknown;
      }) => {
        capturedResolveNs = options.resolveNs;
        capturedDnsResolverKeys = Object.keys(options.dnsResolvers || {}).sort();
        return { applicable: true, state: 'unknown', confidence: 'medium' };
      },
    });
    assert.equal(result.availability.state, 'unknown');
    assert.equal(typeof capturedResolveNs, 'function');
    assert.deepEqual(capturedDnsResolverKeys, [
      'resolve4', 'resolve6', 'resolveCaa', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveSoa', 'resolveTxt',
    ]);
  });

  test('reports each planned deep source once without exposing or changing its raw result', async () => {
    const settlements: Array<{
      source: string;
      state: string;
      fragment: unknown;
    }> = [];
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => null,
      fetchRegistrarRdapRecord: async () => null,
      buildWhoisChain: async () => [
        { server: 'whois.iana.org', response: 'refer: whois.example\n' },
        { server: 'whois.example', response: 'No match' },
      ],
      checkDomainAvailability: async () => ({
        state: 'unknown',
        confidence: 'low',
        deepScanComplete: false,
        privateDetail: 'must not enter the progress fragment',
      }),
      collectObservedNetworkContext: async () => null,
      onSourceSettled(settlement: {
        source: string;
        state: string;
        fragment: unknown;
      }) {
        settlements.push(settlement);
      },
    });

    assert.equal(result.availability.state, 'unknown');
    assert.deepEqual(
      [...settlements.map((item) => item.source)].sort(),
      ['domain_evidence', 'network_context', 'rdap', 'registrar_rdap', 'whois'],
    );
    assert.equal(new Set(settlements.map((item) => item.source)).size, settlements.length);
    assert.equal(JSON.stringify(settlements).includes('privateDetail'), false);
    assert.equal(
      settlements.find((item) => item.source === 'domain_evidence')?.state,
      'partial',
    );
  });

  test('ignores presentation callback failures so evidence collection remains authoritative', async () => {
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => null,
      fetchRegistrarRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({
        state: 'registered',
        confidence: 'medium',
      }),
      collectObservedNetworkContext: async () => null,
      onSourceSettled() {
        throw new Error('presentation callback failed');
      },
    });
    assert.equal(result.availability.state, 'registered');
  });

  test('fetches RDAP and WHOIS once and reuses both for availability', async (context) => {
    const catalogueTime = Math.max(
      Date.parse(REGISTRAR_STANDING_CATALOGUE.iana.observedAt),
      Date.parse(REGISTRAR_STANDING_CATALOGUE.icann.reviewedAt),
    );
    context.mock.timers.enable({ apis: ['Date'], now: catalogueTime });
    const rdapRecord = {
      fetchedAt: new Date(catalogueTime).toISOString(),
      rdapServer: 'https://rdap.example/domain/example.com',
      transportSecurity: 'https',
      upstreamStatus: 200,
      data: { ldhName: 'EXAMPLE.COM' },
      parsed: { domain: 'EXAMPLE.COM', registrarIanaId: '2', statuses: [], nameservers: [], events: [] },
      attempts: [
        { endpoint: 'https://first.example/domain/example.com', outcome: 'rate_limited', selected: false },
        { endpoint: 'https://rdap.example/domain/example.com', outcome: 'success', selected: true },
      ],
    };
    const whoisChain = [
      { server: 'whois.iana.org', queriedAt: '2026-01-01T00:00:00Z', response: 'refer: whois.example\n' },
      {
        server: 'whois.example',
        queriedAt: '2026-01-01T00:00:01Z',
        response: 'Domain Name: EXAMPLE.COM\nRegistrar: Example Registrar\n',
      },
    ];
    let rdapCalls = 0;
    let whoisCalls = 0;
    let availabilityCalls = 0;

    const lookup = () => runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => { rdapCalls += 1; return rdapRecord; },
      buildWhoisChain: async () => { whoisCalls += 1; return whoisChain; },
      checkDomainAvailability: async (domain: string, options: AvailabilityFixtureOptions) => {
        availabilityCalls += 1;
        assert.equal(domain, 'example.com');
        assert.equal(options.observationHostname, 'login.example.com');
        assert.equal(options.includeExtendedDnsContext, true);
        assert.equal(options.includeCredentialSurfaceProfile, true);
        assert.equal(options.includePublicationMetadata, true);
        assert.equal(options.includeDeliveryMetadata, true);
        assert.equal(await options.rdapRecordPromise, rdapRecord);
        assert.equal(await options.whoisChainPromise, whoisChain);
        return { state: 'registered', confidence: 'high' };
      },
    });
    const result = await lookup();

    assert.equal(rdapCalls, 1);
    assert.equal(whoisCalls, 1);
    assert.equal(availabilityCalls, 1);
    const parsedRdap = requiredValue(successfulRdap(result).parsed);
    assert.ok('domain' in parsedRdap);
    assert.equal(parsedRdap.domain, 'EXAMPLE.COM');
    assert.equal(requiredValue(result.whois.parsed).registrationStatus, 'registered');
    assert.equal(result.availability.domain, 'example.com');
    assert.equal(Object.hasOwn(result.availability, 'inputHostname'), false);
    assert.equal(Object.hasOwn(result.availability, 'registrableDomain'), false);
    assert.equal(Object.hasOwn(result.availability, 'isSubdomain'), false);
    assert.equal(result.diagnostics.version, 8);
    assert.equal(result.diagnostics.rdap.status, 'success');
    assert.equal(result.diagnostics.rdap.transportSecurity, 'https');
    assert.deepEqual(result.diagnostics.rdap.attempts, rdapRecord.attempts);
    assert.equal(result.diagnostics.whois.status, 'complete');
    assert.equal(result.diagnostics.availability.status, 'complete');
    const registrarStanding = requiredValue(result.registrarStanding);
    assert.equal(registrarStanding.ianaId, '2');
    assert.equal(registrarStanding.accreditation.state, 'accredited');
    assert.equal(registrarStanding.assessment.state, 'accredited');

    context.mock.timers.setTime(catalogueTime + (REGISTRAR_STANDING_MAX_AGE_DAYS + 1) * 86_400_000);
    const agedStanding = requiredValue((await lookup()).registrarStanding);
    assert.equal(agedStanding.accreditation.state, 'accredited');
    assert.equal(agedStanding.accreditation.sourceHealth, 'stale');
    assert.equal(agedStanding.assessment.state, 'unknown');
    assert.equal(rdapCalls, 2);
    assert.equal(whoisCalls, 2);
    assert.equal(availabilityCalls, 2);
  });

  test('normalises matching registrar IDs and refuses conflicting source identities', async () => {
    const run = (rdapIanaId: string, whoisIanaId: string) => runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => ({
        rdapServer: 'https://rdap.example/domain/example.com',
        transportSecurity: 'https',
        upstreamStatus: 200,
        data: { ldhName: 'EXAMPLE.COM' },
        parsed: { domain: 'EXAMPLE.COM', registrarIanaId: rdapIanaId, statuses: [], nameservers: [], events: [] },
        attempts: [],
      }),
      buildWhoisChain: async () => [{ server: 'whois.iana.org', response: 'refer: whois.example' }, {
        server: 'whois.example',
        response: `Domain Name: EXAMPLE.COM\nRegistrar IANA ID: ${whoisIanaId}\n`,
      }],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
    });

    const matching = await run('0002', '2');
    assert.equal(requiredValue(matching.registrarStanding).ianaId, '2');
    const conflicting = await run('2', '3');
    assert.equal(requiredValue(conflicting.registrarStanding).ianaId, null);
    assert.equal(requiredValue(conflicting.registrarStanding).assessment.state, 'unknown');
    const repeated = await run('2', '2\nRegistrar IANA ID: 4');
    assert.equal(requiredValue(repeated.registrarStanding).ianaId, null);
    const same = await run('2', '2\nRegistrar IANA ID: 0002');
    assert.equal(requiredValue(same.registrarStanding).ianaId, '2');
  });

  test('registrar standing and recovery never choose between IANA IDs by entity or identifier order', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T00:00:00.000Z') });
    const id = (identifier: string) => ({ type: 'IANA Registrar ID', identifier });
    const registrar = (...ids: string[]) => ({ roles: ['registrar'], publicIds: ids.map(id) });
    const at = '2026-09-06T01:00:00.000Z';
    const domain = 'example.test';
    const previous = requiredValue(recoveryPublication(domain, {
      fetchedAt: '2026-09-05T01:00:00.000Z', parsed: { domain, registrarIanaId: '4' },
    }, { status: 'success' }, at));
    for (const ids of [['2', '4'], ['4', '2'], ['02', '2']]) {
      const expected = ids[0] === '02' ? '2' : null;
      for (const entities of [ids.map(value => registrar(value)), [registrar(...ids)]]) {
        const parsed = requiredValue(parseRdap('domain', { ldhName: domain, entities }));
        assert.equal(parsed.registrarIanaId, expected);
        assert.equal(resolveRegistrarIanaId(parsed, { registrarIanaId: '2' }), expected);
        const rdap = { upstreamStatus: 200, parsed, fetchedAt: at };
        const result = await runFullLookup({ type: 'domain', value: domain, registrableDomain: domain, inputHostname: domain, isSubdomain: false }, {
          fast: true, featurePolicy: networkFeaturePolicy({}), fetchRdapRecord: async () => rdap,
          checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high', source: 'rdap' }),
        });
        const standing = requiredValue(result.registrarStanding);
        assert.equal(standing.ianaId, expected);
        if (!expected) assert.equal(standing.assessment.state, 'unknown');
        const next = requiredValue(recoveryPublication(domain, rdap, { status: 'success' }, at));
        assert.equal(compareRecoveryPublications([previous, next], domain, at).changed, expected ? 'id_changed' : 'unknown');
        const evidence = buildLookupEvidence({ ...result, query: domain, type: 'domain', registrableDomain: domain });
        const text = JSON.stringify(evidence);
        assert.equal((await verifyOfflineArtifact(text)).state, 'structure_valid');
        const replay = await parseLookupEvidenceReplay(text, { includeRecovery: true });
        assert.equal(replay.recoveryPublication?.registrarId, expected);
      }
    }
    for (const entities of [[registrar(...Array<string>(20).fill('2'), '4')], Array.from({ length: 6 }, () => registrar('2'))]) {
      const partial = requiredValue(parseRdap('domain', { ldhName: domain, entities }));
      assert.equal(partial.entitiesTruncated, true);
      assert.equal(partial.registrarIanaId, null);
      assert.equal(resolveRegistrarIanaId(partial, { registrarIanaId: '2' }), null);
    }
  });

  test('keeps a usable WHOIS result when RDAP fails', async () => {
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => { throw new Error('RDAP timed out'); },
      buildWhoisChain: async () => [
        { server: 'whois.iana.org', queriedAt: '2026-01-01T00:00:00Z', response: 'refer: whois.example\n' },
        { server: 'whois.example', queriedAt: '2026-01-01T00:00:01Z', response: 'No match for EXAMPLE.COM' },
      ],
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        await assert.rejects(options.rdapRecordPromise, /timed out/);
        assert.ok(Array.isArray(await options.whoisChainPromise));
        return { state: 'available', confidence: 'medium' };
      },
    });

    assert.match(failedRdap(result).error, /timed out/);
    assert.equal(requiredValue(result.whois.parsed).registrationStatus, 'not_found');
    assert.equal(result.availability.state, 'available');
    assert.equal(result.diagnostics.rdap.status, 'error');
    assert.equal(result.diagnostics.rdap.errorCode, 'RDAP_UPSTREAM_FAILED');
    assert.equal(result.diagnostics.whois.status, 'complete');
    const evidence = buildLookupEvidence(createLookupHttpResponse(classifiedDomain.inputHostname!, classifiedDomain, result));
    for (const insights of [result.registryInsights, evidence.analysis.registryInsights]) {
      const lifecycle = recordValue(requiredValue(insights).lifecycle);
      assert.equal(lifecycle.stage, 'unknown');
      assert.equal(lifecycle.pendingDelete, null);
      assert.deepEqual(lifecycle.hold, { client: null, server: null });
      assert.deepEqual(lifecycle.locks, { client: null, server: null, clientStatuses: [], serverStatuses: [] });
    }
    assert.match(formatTerminalLookup(result), /Lifecycle\s+Lifecycle unavailable/iu);
    const report = buildLookupEvidenceReport(evidence);
    assert.match(report.registryInterpretation.find(item => item.label === 'Lifecycle')?.value ?? '', /^Lifecycle unavailable$/iu);
  });

  test('bounds source failure detail before returning a browser-valid response', async () => {
    const noisyReason = `upstream\n\terror ${'x'.repeat(400)}`;
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => { throw new Error(noisyReason); },
      buildWhoisChain: async () => { throw new Error(noisyReason); },
      checkDomainAvailability: async () => ({
        applicable: true,
        domain: 'example.com',
        state: 'unknown',
        confidence: 'low',
      }),
    });
    const rdapError = failedRdap(result).error;
    assert.ok(typeof result.whois.error === 'string');
    assert.equal(rdapError.length, 240);
    assert.equal(result.whois.error.length, 240);
    assert.doesNotMatch(rdapError, /[\u0000-\u001f\u007f]/u);
    assert.doesNotMatch(result.whois.error, /[\u0000-\u001f\u007f]/u);

    const response = createLookupHttpResponse('example.com', classifiedDomain, result);
    assert.equal(parseLookupHttpResponse(response).ok, true);
  });

  test('reports a root-only IANA WHOIS response as unsupported domain WHOIS', async () => {
    const rootOnlyChain = [{
      server: 'whois.iana.org',
      response: 'domain: COM\norganisation: Example Registry\nwhois:        \nstatus: ACTIVE\nsource: IANA\n',
    }];
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => ({
        rdapServer: 'https://rdap.example/domain/example.com',
        transportSecurity: 'https',
        upstreamStatus: 200,
        data: { ldhName: 'EXAMPLE.COM' },
        parsed: { domain: 'EXAMPLE.COM', statuses: [], nameservers: [], events: [] },
      }),
      buildWhoisChain: async () => rootOnlyChain,
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
    });

    assert.deepEqual(result.whois.chain, rootOnlyChain);
    assert.equal(result.whois.parsed, undefined);
    assert.equal(result.diagnostics.whois.status, 'unsupported');
    assert.equal(result.diagnostics.whois.errorCode, null);
  });

  test('keeps attempted discovery uncertainty consistent in final results, progress, receipts and offline evidence', async () => {
    const rootRecord = 'domain: COM\norganisation: Example Registry\nwhois: \nstatus: ACTIVE\nsource: IANA\n';
    for (const scenario of [
      { response: '', state: 'partial' },
      { response: 'Query rate limit exceeded.', state: 'partial' },
      { response: 'Service temporarily unavailable.', state: 'partial' },
      { response: 'Unrecognised discovery response.', state: 'partial' },
      { response: rootRecord.replace('COM', 'TEST'), state: 'partial' },
      { response: rootRecord, state: 'unsupported' },
      { response: 'refer: whois.registry.example', state: 'complete' },
      { response: null, state: 'error' },
    ] as const) {
      const calls: string[] = [];
      const settlements: Array<{ source: string; state: string; fragment: { limitation?: string } }> = [];
      const receipts: LookupCollectionReceipt[] = [];
      const result = await runFullLookup(classifiedDomain, {
        fetchRdapRecord: async () => null,
        buildWhoisChain: () => buildWhoisChainUncached('example.com', {
          whoisQuery: async server => {
            calls.push(server);
            if (scenario.response === null) throw new Error('Fixture transport failure');
            return server === 'whois.iana.org' ? scenario.response : 'Domain Name: EXAMPLE.COM\nRegistrar: Example Registrar';
          },
        }),
        checkDomainAvailability: async () => ({ state: 'unknown', confidence: 'low' }),
        onSourceSettled: (value: typeof settlements[number]) => settlements.push(value),
        onCollectionReceipt: (value: LookupCollectionReceipt) => receipts.push(value),
      });
      assert.deepEqual(calls, scenario.state === 'complete' ? ['whois.iana.org', 'whois.registry.example'] : ['whois.iana.org']);
      const settlement = settlements.find(row => row.source === 'whois')!;
      const state = scenario.state === 'complete' ? 'success' : scenario.state;
      assert.equal(result.diagnostics.whois.status, scenario.state);
      assert.equal(settlement.state, state);
      assert.equal(receipts.length, 1);
      const receipt = receipts[0]!.sources.find(row => row.source === 'whois')!;
      assert.equal(receipt.settlement, state);
      assert.equal(receipt.attempt, 'started');
      assert.equal(receipt.complete, scenario.state === 'complete');
      const strict = lookupStrictExitFindings(result).filter(finding => finding.path === 'diagnostics.whois.status');
      assert.deepEqual(strict.map(finding => finding.state), ['partial', 'error'].includes(scenario.state) ? [scenario.state] : []);
      if (scenario.state === 'partial') {
        assert.equal(result.whois.parsed?.registrationStatus, 'inconclusive');
        assert.equal(result.whois.parsed?.notFound, false);
        assert.doesNotMatch(settlement.fragment.limitation ?? '', /no service|not queried/iu);
        assert.doesNotMatch(formatTerminalLookup(result), /WHOIS detail\s+.*did not publish/iu);
      }
      const http = createLookupHttpResponse('example.com', classifiedDomain, result);
      assert.equal(parseLookupHttpResponse(http).ok, true);
      const evidence = buildLookupEvidence(http);
      assert.equal(evidence.sources.whois.status, scenario.state);
      const json = JSON.stringify(evidence);
      assert.equal((await verifyOfflineArtifact(json)).state, 'structure_valid');
      const replay = await parseLookupEvidenceReplay(json, { expectedSha256: createHash('sha256').update(json).digest('hex') });
      assert.equal(replay.sources.find(source => source.id === 'whois')?.state, scenario.state);
      assert.equal(replay.digestVerified, true);
    }
  });

  test('keeps non-published protocols and permission restrictions distinct through live results and offline export', async () => {
    for (const [domain, rdapAvailable, whoisAvailable, whoisStatus] of [
      ['example.dev', true, false, 'unsupported'],
      ['example.com', false, true, 'complete'],
      ['example.gt', false, false, 'unsupported'],
      ['example.es', true, false, 'skipped'],
    ] as const) {
      const settlements: Array<{ source: string; state: string }> = [];
      const data = { objectClassName: 'domain', ldhName: domain, status: ['active'] };
      const query = { type: 'domain' as const, value: domain, registrableDomain: domain, inputHostname: domain, isSubdomain: false };
      const result = await runFullLookup(query, {
        fetchRdapRecord: async () => rdapAvailable ? {
          fetchedAt: '2026-01-01T00:00:00.000Z',
          rdapServer: `https://registry.example/rdap/domain/${domain}`, upstreamStatus: 200,
          transportSecurity: 'https', data, parsed: parseRdap('domain', data),
        } : null,
        buildWhoisChain: async () => whoisAvailable ? [
          { server: 'whois.iana.org', queriedAt: '2026-01-01T00:00:00Z', response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt: '2026-01-01T00:00:01Z', response: `Domain Name: ${domain}\nRegistrar: Example Registrar` },
        ] : buildWhoisChainUncached(domain, { whoisQuery: async () => assert.fail('Policy must not issue a WHOIS query') }),
        checkDomainAvailability: async () => ({ applicable: true, domain, state: rdapAvailable || whoisAvailable ? 'registered' : 'unknown', confidence: 'low' }),
        onSourceSettled: (value: { source: string; state: string }) => settlements.push(value),
      });
      const rdapStatus = rdapAvailable ? 'success' : 'unsupported';
      assert.equal(result.diagnostics.rdap.status, rdapStatus);
      assert.equal(result.diagnostics.whois.status, whoisStatus);
      assert.equal(settlements.find(row => row.source === 'rdap')?.state, rdapStatus);
      assert.equal(settlements.find(row => row.source === 'whois')?.state, whoisAvailable ? 'success' : whoisStatus);
      assert.equal('error' in result.rdap, false);
      assert.equal(result.whois.error, undefined);
      assert.deepEqual(lookupStrictExitFindings(result).filter(finding => /^diagnostics\.(?:rdap|whois)\b/u.test(finding.path)), []);
      if (!whoisAvailable) {
        assert.equal(result.whois.parsed, undefined);
        assert.equal(result.diagnostics.whois.queriedAt, null);
        assert.equal(result.diagnostics.whois.failedHop, null);
        assert.match(formatTerminalLookup(result), /WHOIS detail\s+.*no socket was opened/u);
        const insights = recordValue(result.registryInsights);
        assert.equal(recordValue(recordValue(insights.contactDisclosure).whois).state, 'unavailable');
        assert.doesNotMatch(JSON.stringify(insights), /WHOIS referral chain was incomplete/u);
      }
      const http = createLookupHttpResponse(domain, query, result);
      assert.equal(parseLookupHttpResponse(http).ok, true);
      const evidence = buildLookupEvidence(http);
      assert.equal(evidence.sources.rdap.status, rdapStatus);
      assert.equal(evidence.sources.whois.status, whoisStatus);
      if (!whoisAvailable) {
        assert.equal(evidence.sources.whois.parsed, null);
        assert.deepEqual(evidence.sources.whois.chain, []);
      }
      if (!rdapAvailable) assert.equal(evidence.sources.rdap.parsed, null);
      const json = JSON.stringify(evidence);
      const verification = await verifyOfflineArtifact(json);
      assert.equal(verification.state, 'structure_valid');
      const replay = await parseLookupEvidenceReplay(json, { expectedSha256: createHash('sha256').update(json).digest('hex') });
      assert.equal(replay.sources.find(source => source.id === 'rdap')?.state, rdapStatus);
      assert.equal(replay.sources.find(source => source.id === 'whois')?.state, whoisStatus);
      assert.equal(replay.digestVerified, true);
    }
  });

  test('reports an initial WHOIS transport failure as an error, not missing support', async () => {
    const chain = [{ server: 'whois.iana.org', error: 'Fixture transport failure' }];
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => chain,
      checkDomainAvailability: async () => ({ state: 'unknown', confidence: 'low' }),
    });
    assert.equal(result.diagnostics.whois.status, 'error');
    assert.equal(result.whois.error, 'Fixture transport failure');
    assert.ok(lookupStrictExitFindings(result).some(finding => finding.path === 'diagnostics.whois.status' && finding.state === 'error'));
    assert.equal(requiredValue(result.whois.parsed).registrationStatus, 'inconclusive');
    assert.deepEqual(result.whois.chain, chain);
  });

  test('retains bounded RDAP attempt provenance when every endpoint fails', async () => {
    const attempts = [{
      endpoint: 'https://rdap.example/domain/example.com',
      transportSecurity: 'https', status: null, outcome: 'timeout', detail: 'request timed out', selected: false,
    }];
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => {
        throw Object.assign(new Error('RDAP endpoints failed'), { attempts });
      },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        await assert.rejects(options.rdapRecordPromise, /endpoints failed/);
        return { state: 'unknown', confidence: 'low' };
      },
    });

    assert.deepEqual(result.rdap.attempts, attempts);
    assert.deepEqual(result.diagnostics.rdap.attempts, attempts);
  });

  test('network reports do not describe an unrecorded RDAP time as withheld', async () => {
    const generatedAt = '2026-07-29T01:02:03.000Z';
    for (const query of [
      { type: 'ipv4', value: '192.0.2.8' },
      { type: 'ipv6', value: '2001:db8::8' },
      { type: 'asn', value: '64496' },
    ] as const) {
      const target = query.type === 'asn' ? 'AS' + query.value : query.value;
      for (const status of ['unsupported', 'disabled', 'error', 'partial']) {
        const result = await runFullLookup(query, {
          fast: true,
          featurePolicy: networkFeaturePolicy(status === 'disabled' ? { WHOISLEUTH_DISABLE_RDAP: '1' } : {}),
          fetchRdapRecord: async () => {
            if (status === 'error') throw new Error('RDAP unavailable');
            if (status === 'partial') return { upstreamStatus: 200, parsed: { handle: 'EXAMPLE' } };
            return null;
          },
        });
        const response = createLookupHttpResponse(target, query, { ...result, generatedAt });
        const parsed = parseLookupHttpResponse(JSON.parse(JSON.stringify(response)));
        assert.ok(parsed.ok, query.type + ': ' + status);
        const diagnostic = recordValue(parsed.value.diagnostics.rdap);
        assert.equal(diagnostic.status, status);
        assert.equal(diagnostic.timeStatus, 'missing');
        assert.equal(diagnostic.fetchedAt, null);
        const evidence = buildLookupEvidence(parsed.value, { generatedAt });
        assert.equal(evidence.diagnostics.rdap.timeStatus, 'missing');
        assert.equal(evidence.diagnostics.rdap.fetchedAt, null);
        const report = buildLookupReadableReport(parsed.value, { generatedAt }).replaceAll('\\', '');
        assert.ok(report.includes('**RDAP:** ' + status));
        assert.ok(report.includes('**RDAP fetched:** Not reported'));
        assert.doesNotMatch(report, /RDAP: observation time withheld/u);
      }
    }
  });

  test('does not run domain availability for IP lookups', async () => {
    let availabilityCalls = 0;
    const result = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => { availabilityCalls += 1; },
    });

    assert.equal(availabilityCalls, 0);
    assert.deepEqual(result.availability, { applicable: false, type: 'ipv4' });
    assert.equal(result.diagnostics.rdap.status, 'unsupported');
    assert.equal(result.diagnostics.rdap.errorCode, 'RDAP_UNSUPPORTED');
    assert.equal(result.diagnostics.availability.status, 'not_applicable');
  });

  test('reports availability execution failures separately from an unknown result', async () => {
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => { throw new Error('enrichment failed'); },
    });

    assert.equal(result.availability.state, 'unknown');
    assert.equal(result.diagnostics.availability.status, 'error');
    assert.equal(result.diagnostics.availability.errorCode, 'AVAILABILITY_CHECK_FAILED');
  });

  test('compact draft contacts must belong to the registration before its publication is omitted', async () => {
    const domain = classifiedDomain.value;
    const target = classifiedDomain.inputHostname!;
    for (const name of [domain, target, 'other.test', undefined]) {
      const contacts = { registrant: { email: 'holder@host.test' }, abuse: { email: 'reports@host.test' } };
      const raw = createLookupHttpResponse(target, classifiedDomain, await runCompactLookup(classifiedDomain, {
        compact: true, fast: true,
        fetchRdapRecord: async () => ({ upstreamStatus: 200, parsed: { domain: name, ...contacts } }),
        checkDomainAvailability: async () => ({ applicable: true, domain, source: 'rdap', state: 'registered', confidence: 'high', ...contacts }),
      }));
      const result = parseCompactLookupHttpResponse(raw, target);
      assert.ok(result.ok);
      const row = normalizeBulkScanResult(result.value, { targetDomain: target, mode: 'fast', profile: null, candidate: null });
      assert.equal(row.registrant?.email ?? null, name === domain ? contacts.registrant.email : null);
      assert.equal(row.abuseEvidence?.abuseEmail ?? null, name === domain ? contacts.abuse.email : null);
    }
  });

  test('full and compact HTTP captures supply usable Case dates through their source evidence', async () => {
    const observedAt = '2026-07-15T00:00:00.000Z';
    const savedAt = '2026-07-21T00:00:00.000Z';
    const domain = classifiedDomain.value;
    const collectors = {
      fast: true,
      fetchRdapRecord: async () => ({
        rdapServer: 'https://rdap.example/domain/example.com',
        upstreamStatus: 200, fetchedAt: observedAt,
        data: { ldhName: domain.toUpperCase() },
        parsed: { domain, registrar: { name: 'Fixture registrar' } },
      }),
      checkDomainAvailability: async () => ({
        applicable: true, domain, state: 'registered', confidence: 'high',
        registrar: { name: 'Fixture registrar' },
      }),
    };
    const target = classifiedDomain.inputHostname!;
    const full = parseLookupHttpResponse(createLookupHttpResponse(
      target, classifiedDomain, await runFullLookup(classifiedDomain, collectors),
    ));
    assert.ok(full.ok);
    const analysed = buildLookupRouteAnalysis({
      now: savedAt, result: full.value, lookupView: createLookupViewModel(full.value),
      profile: null, task: 'general', completedLookupDepth: 'fast',
    });
    assert.equal(analysed.caseEvidence.capturedAt, observedAt);

    const compact = parseCompactLookupHttpResponse(createLookupHttpResponse(
      target, classifiedDomain, await runCompactLookup(classifiedDomain, { ...collectors, compact: true }),
    ), target);
    assert.ok(compact.ok);
    const row = normalizeBulkScanResult(compact.value, { targetDomain: domain, mode: 'fast', profile: null, candidate: null });
    const snapshot = createCase(bulkCaseInput(row), savedAt).evidenceHistory[0];
    assert.equal(snapshot?.capturedAt, observedAt);
    assert.equal(snapshot?.registrar, 'Fixture registrar');
  });

  test('an abuse contact holder stays in the full record and leaves exports, Bulk rows and compact answers unchanged', async t => {
    const fetchedAt = '2026-08-02T00:00:03.000Z', savedAt = '2026-08-02T00:00:06.000Z', address = 'desk@example.test';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(savedAt) });
    const target = classifiedDomain.inputHostname!, domain = classifiedDomain.value;
    const desk = { objectClassName: 'entity', roles: ['abuse'], vcardArray: ['vcard', [['email', {}, 'text', address]]] };
    for (const [holder, entities, kinds] of [
      ['registrar', [{ objectClassName: 'entity', roles: ['registrar'], handle: 'PARTY-1', entities: [desk] }], ['registrar']],
      ['publisher', [desk], ['registry']],
      ['unresolved', [{ objectClassName: 'entity', roles: ['registrant'], handle: 'PARTY-1', entities: [desk] }], []],
    ] as const) {
      const parsed = parseRdap('domain', { objectClassName: 'domain', ldhName: domain, entities });
      const collectors = {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({ upstreamStatus: 200, fetchedAt, parsed }),
        fetchRegistrarRdapRecord: async () => null, buildWhoisChain: async () => [], collectObservedNetworkContext: async () => null,
      };
      const result = await runFullLookup(classifiedDomain, collectors);
      const kindsOf = (document: unknown) => recordValue(recordValue(document).registryInsights).abuseRouting as { kind: string; contact: string }[];
      assert.deepEqual(kindsOf(result).map(route => route.kind), kinds, holder);

      // A private saved Lookup keeps the holder and reads back to the same routes.
      const saved = parseSavedLookupDocument(serializeCliLookupDocument(buildCliLookupDocument(target, classifiedDomain, result, savedAt, 'deep')));
      assert.equal(recordValue(recordValue(recordValue(saved.rdap).parsed).abuse).abuseContactOf, holder);
      assert.deepEqual(kindsOf(saved), kindsOf(result), holder);

      // The portable export carries neither the contact nor its holder, and still verifies and replays.
      const response = createLookupHttpResponse(target, classifiedDomain, result);
      const portable = JSON.stringify(buildLookupEvidence(response, { generatedAt: savedAt }));
      assert.doesNotMatch(portable, /abuseContactOf|desk@example\.test/u);
      assert.equal((await verifyOfflineArtifact(portable)).state, 'structure_valid');
      assert.equal((await parseLookupEvidenceReplay(portable)).sources.find(source => source.id === 'rdap')?.state, 'success');

      // Compact answers and Bulk rows keep the published address without a role.
      const compact = createLookupHttpResponse(target, classifiedDomain, await runCompactLookup(classifiedDomain, { ...collectors, compact: true }));
      const admitted = parseCompactLookupHttpResponse(JSON.parse(JSON.stringify(compact)), target);
      assert.ok(admitted.ok);
      const row = normalizeBulkScanResult(admitted.value, { targetDomain: domain, mode: 'deep', profile: null, candidate: null });
      assert.equal(row.abuseEvidence?.abuseEmail, address);
      assert.doesNotMatch(JSON.stringify([compact, row]), /abuseContactOf/u);
      assert.equal(createCase(bulkCaseInput(row), savedAt).actions.length, 0);
    }
  });

  test('Lookup, saved CLI briefs and compact Bulk use the registry query time even after a failed referral', async t => {
    const discoveryAt = '2026-08-02T00:00:01.000Z';
    const between = '2026-08-02T00:00:02.000Z';
    const registryAt = '2026-08-02T00:00:03.000Z';
    const tooLate = '2026-08-02T00:00:03.001Z';
    const registrarAt = '2026-08-02T00:00:05.000Z';
    const savedAt = '2026-08-02T00:00:06.000Z';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(savedAt) });
    const target = classifiedDomain.inputHostname!;
    const expires = '2027-08-13T04:00:00.000Z';
    const success = { response: 'Domain Name: EXAMPLE.COM\nRegistrar: Example' };
    const timeout = { error: 'connect ETIMEDOUT' };
    for (const [created, last, state, age, expiry] of [
      ['2026-07-20T04:00:00.000Z', timeout, 'partial', 12, expires],
      [between, success, 'complete', 0, expires],
      [between, timeout, 'partial', 0, expires],
      [registryAt, { response: 'WHOIS LIMIT EXCEEDED - please try again later.' }, 'partial', 0, expires],
      [tooLate, success, 'complete', null, expires],
      [tooLate, timeout, 'partial', null, expires],
      [between, { response: 'No match for EXAMPLE.COM.' }, 'partial', null, null],
    ] as const) {
      const registry = [
        'Domain Name: EXAMPLE.COM', 'Registrar WHOIS Server: whois.registrar.example',
        'Creation Date: ' + created, 'Registry Expiry Date: 2027-08-13T04:00:00Z',
      ].join('\n');
      const collectors = {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => null,
        buildWhoisChain: async () => [
          { server: 'whois.iana.org', queriedAt: discoveryAt, response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt: registryAt, response: registry },
          { server: 'whois.registrar.example', queriedAt: registrarAt, ...last },
        ],
      };
      const result = await runFullLookup(classifiedDomain, collectors);
      const creation = age === null ? null : created;
      assert.equal(result.availability.domainAgeDays, age);
      assert.equal(result.diagnostics.whois.status, state);
      assert.equal(result.diagnostics.whois.queriedAt, registryAt);
      assert.equal(lookupStrictExitFindings(result).some(row => row.path === 'diagnostics.whois.status' && row.state === 'partial'),
        state === 'partial');
      const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
      assert.ok(full.ok);
      assert.deepEqual(buildLookupLifecycleDates(full.value), {
        created: creation, expires: expiry, updated: null,
      });

      const document = buildCliLookupDocument(target, classifiedDomain, result, savedAt, 'deep');
      const olderDiagnostics = {
        ...result.diagnostics, whois: { ...result.diagnostics.whois, queriedAt: discoveryAt },
      };
      delete recordValue(olderDiagnostics.whois).timeStatus;
      for (const saved of [document, { ...document, diagnostics: olderDiagnostics }]) {
        const brief = buildCliLookupBrief(serializeCliLookupDocument(saved), savedAt);
        const dates = brief.facts.filter(row => row.id === 'created' || row.id === 'expires');
        assert.deepEqual(dates.map(row => [row.id, row.value, row.source.id, row.source.state, row.source.observedAt]), [
          ...(creation ? [['created', creation, 'whois', state, registryAt]] : []),
          ...(expiry ? [['expires', expiry, 'whois', state, registryAt]] : []),
        ]);
      }

      const compact = parseCompactLookupHttpResponse(createLookupHttpResponse(
        target, classifiedDomain, await runCompactLookup(classifiedDomain, { ...collectors, compact: true }),
      ), target);
      assert.ok(compact.ok);
      assert.equal(compact.value.whois, undefined);
      const row = normalizeBulkScanResult(compact.value, { targetDomain: target, mode: 'deep', profile: null, candidate: null });
      assert.deepEqual([row.saved.createdDate, row.saved.expiryDate], [creation, expiry]);
      assert.ok(row.sourceCoverage.some(item => item.source === 'whois' && item.state === state));
    }
  });

  async function checkPublicationTime(
    source: 'rdap' | 'whois',
    response: Parameters<typeof buildLookupReadableReport>[0],
    brief: ReturnType<typeof buildCliLookupBrief>,
    expected: string | null,
  ) {
    const generatedAt = new Date().toISOString();
    const evidence = buildLookupEvidence(response, { generatedAt });
    const replay = await parseLookupEvidenceReplay(JSON.stringify(evidence));
    const report = buildLookupReadableReport(response, { generatedAt, decisionFacts: [] }).replaceAll('\\', '');
    const label = source === 'rdap' ? 'Fetched' : 'Queried';
    const firstPublication = report.split('\n').find(line => line.startsWith('- **' + label + ':** '));
    assert.equal(firstPublication, '- **' + label + ':** ' + (expected ?? 'Not reported'));
    assert.equal(source === 'rdap' ? evidence.sources.rdap.fetchedAt : evidence.sources.whois.queriedAt, expected);
    assert.equal(replay.sources.find(row => row.id === source)?.observedAt, expected);
    assert.equal(brief.sourceHealth.find(row => row.id === source)?.observedAt, expected);
    const created = buildLookupKeyFacts(response).find(row => row.id === 'registration.created');
    assert.equal(created?.observedAt, expected);
    if (source === 'rdap') {
      const scope = buildLookupEvidenceScope(response);
      assert.equal(scope.sources.find(row => row.id === 'registry')?.observedAt, expected);
    }
  }

  test('WHOIS uses the registry clock at settlement even if assembly finishes later', async t => {
    const collectedAt = '2026-08-02T00:00:06.000Z';
    const created = '2026-08-02T00:00:02.000Z';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(collectedAt) });
    for (const [queriedAt, valid] of [[collectedAt, true], ['2026-08-02T00:00:06.001Z', false]] as const) {
      t.mock.timers.setTime(Date.parse(collectedAt));
      const settlements: string[] = [];
      const receipts: LookupCollectionReceipt[] = [];
      const result = await runFullLookup(classifiedDomain, {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => null,
        buildWhoisChain: async () => [
          { server: 'whois.iana.org', queriedAt: '2026-08-02T00:00:01Z', response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt, response: 'Domain Name: EXAMPLE.COM\nCreation Date: ' + created },
        ],
        onSourceSettled(value: { source: string; state: string }) {
          if (value.source !== 'whois') return;
          settlements.push(value.state);
          t.mock.timers.tick(1_000);
        },
        onCollectionReceipt: (receipt: LookupCollectionReceipt) => receipts.push(receipt),
      });
      assert.ok(Date.now() > Date.parse(queriedAt));
      assert.deepEqual(settlements, [valid ? 'success' : 'partial']);
      assert.equal(receipts[0]?.sources.find(row => row.source === 'whois')?.settlement, settlements[0]);
      assert.equal(result.diagnostics.whois.status, valid ? 'complete' : 'partial');
      assert.equal(result.availability.domainAgeDays, valid ? 0 : null);
      const full = parseLookupHttpResponse(createLookupHttpResponse(classifiedDomain.inputHostname!, classifiedDomain, result));
      assert.ok(full.ok);
      assert.equal(buildLookupLifecycleDates(full.value).created, valid ? created : null);
      const savedAt = new Date().toISOString();
      const document = buildCliLookupDocument(classifiedDomain.inputHostname!, classifiedDomain, result, savedAt, 'deep');
      const brief = buildCliLookupBrief(serializeCliLookupDocument(document), savedAt);
      if (valid) {
        const altered = JSON.parse(serializeCliLookupDocument(document));
        altered.whois.queriedAt = savedAt;
        assert.throws(() => parseSavedLookupDocument(JSON.stringify(altered)), /registration observation times/);
        assert.equal(parseLookupHttpResponse({ ...full.value, whois: altered.whois }).ok, false);
        assert.equal(buildLookupEvidence(altered, { generatedAt: savedAt }).sources.whois.queriedAt, queriedAt);
      }
      await checkPublicationTime('whois', full.value, brief, valid ? queriedAt : null);
      assert.equal(savedLookupStamps(document).find(item => item.source === 'whois')?.observedAt, valid ? queriedAt : null);
      const original = originalSourceRefreshFacts('whois', { ...full.value, generatedAt: new Date().toISOString() }, 'deep');
      assert.equal(original.find(row => row.field === 'registration.created')?.observedAt, valid ? queriedAt : null);
    }
  });

  test('a truncated RDAP response stays partial in progress, the receipt and final diagnostics', async () => {
    for (const omissions of [{ serverTruncated: true }, { entitiesTruncated: true }, { fieldsTruncated: ['events'] }]) {
      const settlements: string[] = [];
      const receipts: LookupCollectionReceipt[] = [];
      const result = await runFullLookup(classifiedDomain, {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        buildWhoisChain: async () => [],
        fetchRdapRecord: async () => ({
          upstreamStatus: 200, fetchedAt: '2026-01-02T00:00:00Z', data: {},
          parsed: { domain: 'example.com', ...omissions },
        }),
        onSourceSettled(value: { source: string; state: string }) { if (value.source === 'rdap') settlements.push(value.state); },
        onCollectionReceipt: (receipt: LookupCollectionReceipt) => receipts.push(receipt),
      });
      assert.deepEqual(settlements, ['partial']);
      assert.equal(receipts[0]?.sources.find(row => row.source === 'rdap')?.settlement, 'partial');
      assert.equal(result.diagnostics.rdap.status, 'partial');
      assert.ok(lookupStrictExitFindings(result).some(row => row.path === 'diagnostics.rdap.status'));
    }
  });

  test('unrelated RDAP omissions keep the source partial without hiding verified lifecycle fields', async t => {
    const now = '2026-08-02T00:00:06.000Z';
    const updated = '2025-01-01T00:00:00.000Z';
    const created = '2020-01-01T00:00:00.000Z', expires = '2027-01-01T00:00:00.000Z';
    const target = classifiedDomain.inputHostname!;
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    for (const [fast, withWhois, extra] of [
      [true, false, { notices: [{ description: ['x'.repeat(801)] }] }],
      [false, false, { notices: [{ description: Array(7).fill('line') }] }],
      [false, true, { links: [{ href: '/relative', rel: 'self' }] }],
    ] as const) {
      const data = { ldhName: 'EXAMPLE.COM', ...extra, events: [
        { eventAction: 'registration', eventDate: created }, { eventAction: 'expiration', eventDate: expires },
        { eventAction: 'last changed', eventDate: updated },
      ] };
      const parsed = requiredValue(parseRdap('domain', data));
      const collectors = {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({ upstreamStatus: 200, fetchedAt: now, data, parsed }),
        buildWhoisChain: async () => withWhois ? [
          { server: 'whois.iana.org', queriedAt: now, response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt: now, response: 'Domain Name: EXAMPLE.COM\nCreation Date: 2019-01-01T00:00:00Z' },
        ] : [],
      };
      const result = await runFullLookup(classifiedDomain, { ...collectors, fast });
      assert.equal(result.diagnostics.rdap.status, 'partial');
      assert.ok(lookupStrictExitFindings(result).some(row => row.path === 'diagnostics.rdap.status'));
      assert.equal(result.availability.createdDateIso, created);
      const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
      assert.ok(full.ok);
      const dates = buildLookupLifecycleDates(full.value);
      assert.deepEqual(dates, { created, expires, updated });
      const mode = fast ? 'fast' : 'deep';
      const analysis = buildLookupRouteAnalysis({
        result: full.value, lookupView: createLookupViewModel(full.value), now,
        profile: null, task: 'general', completedLookupDepth: mode,
      });
      const summary = analysis.lookupSummary.facts.find(fact => fact.label === 'Updated');
      assert.match(summary!.value, /2025/u);
      const portable = buildLookupEvidence(full.value, { generatedAt: now });
      validateLookupEvidenceArtifactStructure(portable);
      assert.equal(portable.diagnostics.rdap.timeStatus, 'accepted');
      assert.equal(portable.sources.rdap.fetchedAt, now);
      const replay = await parseLookupEvidenceReplay(JSON.stringify(portable), { includeRecovery: true });
      assert.equal(replay.recoveryPublication?.observedAt, now);
      assert.equal(replay.recoveryPublication?.complete, false);
      assert.deepEqual(summary!.provenance.sources, ['Registry RDAP']);
      assert.equal(analysis.activationContext.events.find(event => event.id === 'domain-updated')?.date, updated);
      const brief = buildCliLookupBrief(serializeCliLookupDocument(buildCliLookupDocument(target, classifiedDomain, result, now, mode)), now);
      assert.equal(brief.facts.find(row => row.id === 'created')?.source.id, 'rdap');
      const compact = parseCompactLookupHttpResponse(await compactHttpLookup(target, collectors, fast), target);
      assert.ok(compact.ok);
      const row = normalizeBulkScanResult(compact.value, { mode, targetDomain: target, profile: null, candidate: null });
      assert.deepEqual([row.saved.createdDate, row.saved.expiryDate], [created, expires]);
      assert.equal(row.registrationCreation?.source ?? null, withWhois ? 'WHOIS' : null);
    }
  });

  test('Deep Bulk uses only qualified WHOIS dates when the RDAP clock fails, without changing authority', async t => {
    const now = '2026-08-02T00:00:06.000Z';
    const created = '2026-08-02T00:00:02.000Z';
    const expires = '2027-08-02T00:00:00.000Z';
    const target = classifiedDomain.inputHostname!;
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    for (const [fetchedAt, queriedAt, usable] of [
      [null, now, true], ['2099-01-01T00:00:00Z', now, true], [null, null, false], [null, '2026-08-02T00:00:01Z', false],
    ] as const) {
      const collectors = {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({
          upstreamStatus: 200, fetchedAt, data: {},
          parsed: { domain: 'example.com', createdDateIso: '2020-01-01T00:00:00Z' },
        }),
        buildWhoisChain: async () => [
          { server: 'whois.iana.org', response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt, response: [
            'Domain Name: EXAMPLE.COM', 'Creation Date: ' + created, 'Registry Expiry Date: ' + expires, 'Registrar: Private registry text',
          ].join('\n') },
        ],
      };
      const result = await runFullLookup(classifiedDomain, collectors);
      const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
      assert.ok(full.ok);
      const dates = buildLookupLifecycleDates(full.value);
      assert.equal(dates.created, usable ? created : null);
      const brief = buildCliLookupBrief(serializeCliLookupDocument(buildCliLookupDocument(target, classifiedDomain, result, now, 'deep')), now);
      assert.equal(brief.facts.find(row => row.id === 'created')?.source.id ?? null, usable ? 'whois' : null);
      const compact = await compactHttpLookup(target, collectors);
      assert.doesNotMatch(JSON.stringify(compact), /Private registry text|Domain Name:/u);
      const parsed = parseCompactLookupHttpResponse(compact, target);
      assert.ok(parsed.ok);
      assert.equal(parsed.value.availability.source, 'rdap');
      assert.equal(parsed.value.availability.domainAgeDays, null);
      assert.equal(parsed.value.whois, undefined);
      const { saved } = normalizeBulkScanResult(parsed.value, { mode: 'deep', targetDomain: target, profile: null, candidate: null });
      assert.deepEqual([saved.createdDate, saved.expiryDate], [dates.created, dates.expires]);
      if (!usable) continue;
      assert.equal(saved.expiryDate, expires);
      assert.deepEqual(parsed.value.whoisDates, { domainName: 'example.com', createdDateIso: created, expiryDateIso: expires });
      const { diagnostics, whoisDates } = parsed.value;
      for (const changes of [
        { domainName: 'other.example' }, { createdDateIso: '2026-08-02T00:00:06.001Z' },
        { expiryDateIso: '2026-02-30T00:00:00.000Z' }, { registrar: 'not a date' },
        { createdDateIso: null, expiryDateIso: null },
      ]) {
        assert.equal(parseCompactLookupHttpResponse({ ...compact, whoisDates: { ...whoisDates, ...changes } }, target).ok, false);
      }
      for (const changes of [{ status: 'partial' }, { conflictingHop: 'whois.other.example' }, { queriedAt: null }]) {
        const altered = { ...diagnostics, whois: { ...diagnostics.whois, ...changes } };
        assert.equal(parseCompactLookupHttpResponse({ ...compact, diagnostics: altered }, target).ok, false);
      }
      const fast = normalizeBulkScanResult(parsed.value, { mode: 'fast', targetDomain: target, profile: null, candidate: null });
      assert.deepEqual([fast.saved.createdDate, fast.saved.expiryDate], [null, null]);
    }
  });

  test('a backwards clock between settlement and publication downgrades only late sources in both fresh writers', async t => {
    const target = classifiedDomain.inputHostname!;
    const settled = '2026-09-05T00:00:01.000Z';
    const generatedAt = '2026-09-05T00:00:00.999Z';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(settled) });
    for (const late of ['rdap', 'whois'] as const) {
      const fetchedAt = late === 'rdap' ? settled : generatedAt;
      const queriedAt = late === 'whois' ? settled : generatedAt;
      const receipts: LookupCollectionReceipt[] = [];
      const result = await runFullLookup(classifiedDomain, {
        onCollectionReceipt: (receipt: LookupCollectionReceipt) => receipts.push(receipt),
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({
          upstreamStatus: 200, fetchedAt, data: { ldhName: 'EXAMPLE.COM' },
          parsed: { domain: 'example.com', createdDate: '2025-06-01', nameservers: ['ns1.example.com'] },
        }),
        buildWhoisChain: async () => [
          { server: 'whois.iana.org', queriedAt: generatedAt, response: 'refer: whois.registry.example' },
          { server: 'whois.registry.example', queriedAt, response: 'Domain Name: EXAMPLE.COM\nCreation Date: 2025-06-01' },
        ],
      });
      const other = late === 'whois' ? 'rdap' : 'whois';
      const collectionReceipt = receipts[0]!;
      const original = buildCliLookupDocument(target, classifiedDomain, result, settled, 'deep');
      const full = createLookupHttpResponse(target, classifiedDomain, { ...result, generatedAt, collectionReceipt });
      const parsed = parseLookupHttpResponse(full);
      assert.ok(parsed.ok);
      const saved = parseSavedLookupDocument(serializeCliLookupDocument(buildCliLookupDocument(target, classifiedDomain, result, generatedAt, 'deep', { collectionReceipt })));
      assert.equal(recordValue(original.diagnostics[late]).timeStatus, 'accepted');
      for (const doc of [parsed.value, saved]) {
        const review = lookupCollectionReceiptReview(doc.collectionReceipt, lookupReceiptDiagnosticStates(doc))!;
        assert.match(review.sources.find(item => item.id === late)!.outcome, /partial.*not complete/u);
        assert.deepEqual(review.receipt.sources.find(item => item.source === other), collectionReceipt.sources.find(item => item.source === other));
        assert.equal(collectionReceipt.sources.find(item => item.source === late)?.complete, true);
        assert.equal(doc.generatedAt, generatedAt);
        assert.equal(recordValue(doc.diagnostics[late]).timeStatus, 'rejected');
        assert.equal(recordValue(doc.diagnostics[late]).status, 'partial');
        assert.equal(recordValue(doc.diagnostics[other]).timeStatus, 'accepted');
        assert.equal(savedLookupStamps(doc).find(item => item.source === other)?.observedAt, generatedAt);
        assert.equal(savedLookupStamps(doc).find(item => item.source === late)?.observedAt, null);
        const file = buildLookupEvidence(doc, { generatedAt: settled });
        validateLookupEvidenceArtifactStructure(file);
        assert.equal(file.diagnostics[late].timeStatus, 'rejected');
        assert.equal(file.diagnostics[other].timeStatus, 'accepted');
      }
      assert.throws(() => parseSavedLookupDocument(JSON.stringify({ ...original, generatedAt })), /observation times/u);
      assert.equal(parseLookupHttpResponse({ ...full, diagnostics: original.diagnostics }).ok, false);
      const conflicting = createLookupHttpResponse(target, classifiedDomain, {
        ...result, generatedAt,
        collectionReceipt: {
          ...collectionReceipt,
          sources: collectionReceipt.sources.map(item => item.source === late ? { ...item, settlement: 'not_found' } : item),
        },
      });
      const review = lookupCollectionReceiptReview(conflicting.collectionReceipt, lookupReceiptDiagnosticStates(conflicting))!;
      assert.equal(review.sources.find(item => item.id === late)!.summary, 'Inconsistent collection receipt');
    }
  });

  test('a bodyless registry 404 cannot restore a rejected clock in the export or replay', async t => {
    const cutoff = Date.parse('2026-08-02T00:00:06.000Z');
    t.mock.timers.enable({ apis: ['Date'], now: cutoff });
    for (const offset of [1, 0, 1_001]) {
      const result = await runFullLookup(classifiedDomain, {
        fetchRdapRecord: async () => {
          t.mock.timers.setTime(cutoff + offset);
          const reply = await fetchRdapFromBases('domain', 'example.com', ['https://registry.example/'],
            async () => ({ status: 404, ok: false, text: '' }));
          t.mock.timers.setTime(cutoff);
          return reply;
        },
        buildWhoisChain: async () => [],
        checkDomainAvailability: async () => ({ state: 'unknown', confidence: 'low' }),
        onSourceSettled({ source }: { source: string }) {
          if (source === 'rdap') t.mock.timers.tick(1_000);
        },
      });
      const generatedAt = new Date().toISOString();
      const full = createLookupHttpResponse(classifiedDomain.inputHostname!, classifiedDomain, { ...result, generatedAt });
      const file = buildLookupEvidence(full, { generatedAt });
      validateLookupEvidenceArtifactStructure(file);
      const replay = await parseLookupEvidenceReplay(JSON.stringify(file));
      const expected = offset === 0 ? new Date(cutoff).toISOString() : null;
      assert.equal(file.sources.rdap.httpStatus, 404);
      assert.equal(file.sources.rdap.parsed, null);
      assert.equal(file.sources.rdap.status, offset === 0 ? 'not_found' : 'partial');
      assert.equal(file.diagnostics.rdap.fetchedAt, expected);
      assert.equal(file.sources.rdap.fetchedAt, expected);
      assert.equal(replay.sources.find(row => row.id === 'rdap')?.observedAt, expected);
      assert.equal(file.diagnostics.rdap.timeStatus, offset === 0 ? 'accepted' : 'rejected');
    }
  });

  test('registrar RDAP uses its own settlement across receipts, comparisons, saved readings and exports', async t => {
    const cutoff = '2026-08-02T00:00:06.000Z';
    const target = classifiedDomain.inputHostname!;
    const created = '2026-07-01T00:00:00.000Z';
    const registryAt = '2026-08-02T00:00:05.000Z';
    const parsed = parseRdap('domain', {
      ldhName: 'example.com', events: [{ eventAction: 'registration', eventDate: created }],
    });
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(cutoff) });
    for (const [fetchedAt, qualification] of [
      ['2026-08-02T00:00:06.001Z', 'rejected'],
      ['2026-08-02T10:00:06+10:00', 'accepted'],
      ['2026-02-30T00:00:00Z', 'rejected'],
      [null, 'missing'],
    ] as const) {
      t.mock.timers.setTime(Date.parse(cutoff));
      const settlements: string[] = [];
      const receipts: LookupCollectionReceipt[] = [];
      const result = await runFullLookup(classifiedDomain, {
        fetchRdapRecord: async () => ({ upstreamStatus: 200, fetchedAt: registryAt, parsed }),
        fetchRegistrarRdapRecord: async () => ({
          status: 'success', endpoint: 'https://registrar.example/domain/example.com',
          transportSecurity: 'https', upstreamStatus: 200, fetchedAt, parsed,
        }),
        buildWhoisChain: async () => [],
        checkDomainAvailability: async () => ({ state: 'registered', source: 'rdap', confidence: 'high' }),
        onCollectionReceipt: (receipt: LookupCollectionReceipt) => receipts.push(receipt),
        onSourceSettled({ source, state }: { source: string; state: string }) {
          if (source === 'registrar_rdap') {
            settlements.push(state);
            t.mock.timers.tick(1_000);
          }
        },
      });
      const accepted = qualification === 'accepted';
      const expected = accepted ? cutoff : null;
      const state = accepted ? 'success' : 'partial';
      assert.deepEqual(settlements, [state]);
      const receipt = receipts[0]?.sources.find(row => row.source === 'registrar_rdap');
      assert.equal(receipt?.settlement, state);
      assert.equal(receipt?.complete, accepted);
      assert.equal(result.diagnostics.rdap.status, 'success');
      assert.equal(result.availability.state, 'registered');
      assert.equal(result.diagnostics.rdap.registrar?.status, state);
      assert.equal(result.diagnostics.rdap.registrar?.fetchedAt, expected);
      assert.equal(result.diagnostics.rdap.registrar?.timeStatus, qualification);
      if (accepted) {
        const collectionReceipt = receipts[0]!;
        const rolledBack = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, { ...result, generatedAt: registryAt, collectionReceipt }));
        assert.ok(rolledBack.ok);
        const privateCopy = parseSavedLookupDocument(serializeCliLookupDocument(
          buildCliLookupDocument(target, classifiedDomain, result, registryAt, 'deep', { collectionReceipt }),
        ));
        for (const document of [rolledBack.value, privateCopy]) {
          const review = lookupCollectionReceiptReview(document.collectionReceipt, lookupReceiptDiagnosticStates(document))!;
          assert.match(review.sources.find(item => item.id === 'registrar_rdap')!.outcome, /partial.*not complete/u);
          const registry = recordValue(document.diagnostics.rdap);
          assert.equal(registry.timeStatus, 'accepted');
          assert.equal(recordValue(registry.registrar).timeStatus, 'rejected');
          const publication = recordValue(recordValue(document.rdap).registrarRdap);
          assert.equal(publication.status, 'partial');
          assert.equal(publication.fetchedAt, null);
          const file = buildLookupEvidence(document, { generatedAt: cutoff });
          validateLookupEvidenceArtifactStructure(file);
          assert.equal(file.diagnostics.rdap.registrar?.timeStatus, 'rejected');
          assert.equal(file.diagnostics.rdap.fetchedAt, registryAt);
        }
      }
      const now = new Date().toISOString();
      const response = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, { ...result, generatedAt: now }));
      assert.ok(response.ok);
      const full = response.value;
      const view = buildLookupRouteAnalysis({
        result: full, lookupView: createLookupViewModel(full), now, profile: null, task: 'general', completedLookupDepth: 'deep',
      });
      assert.equal(view.evidenceObservedAtById['registrar-rdap'], expected);
      assert.equal(view.evidenceObservedAtById.rdap, registryAt);
      assert.equal(view.registryDisplay.registrarRdap.hasPublication, true);
      assert.equal(view.registryDisplay.registrarRdap.traceState, accepted ? 'complete' : 'partial');
      assert.equal(view.registrarPublicationComparison.fields.find(row => row.label === 'Created')?.status,
        accepted ? 'equivalent' : 'registrar_incomplete');
      assert.equal(buildLookupEvidenceScope(full).sources.find(row => row.id === 'registrar')?.observedAt, expected);
      const saved = serializeCliLookupDocument(buildCliLookupDocument(target, classifiedDomain, result, now, 'deep'));
      const brief = buildCliLookupBrief(saved, now);
      assert.equal(brief.sourceHealth.find(row => row.id === 'registrar_rdap')?.observedAt, expected);
      const altered = JSON.parse(saved);
      altered.diagnostics.rdap.registrar.fetchedAt = registryAt;
      assert.throws(() => parseSavedLookupDocument(JSON.stringify(altered)), /registration observation times/);
      assert.equal(parseLookupHttpResponse({ ...full, diagnostics: altered.diagnostics }).ok, false);
      const file = buildLookupEvidence(full, { generatedAt: now });
      validateLookupEvidenceArtifactStructure(file);
      assert.equal(file.diagnostics.rdap.registrar?.fetchedAt, expected);
      assert.equal(file.diagnostics.rdap.registrar?.timeStatus, qualification);
      if (!accepted && fetchedAt) {
        assert.ok(!JSON.stringify(file).includes(fetchedAt));
        assert.ok(!buildLookupReadableReport(full, { generatedAt: now, decisionFacts: [] }).includes(fetchedAt));
      }
    }
  });

  test('registry routes, graph, CLI readings and DNS rechecks agree on the collection cutoff', async t => {
    const cutoff = '2026-08-02T00:00:06.000Z';
    const target = classifiedDomain.inputHostname!;
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(cutoff) });
    for (const [fetchedAt, expected] of [
      ['2026-08-02T10:00:06+10:00', cutoff],
      ['2026-08-02T00:00:06.001Z', null],
    ] as const) {
      t.mock.timers.setTime(Date.parse(cutoff));
      const result = await runFullLookup(classifiedDomain, {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({
          upstreamStatus: 200, fetchedAt, data: { ldhName: 'EXAMPLE.COM' },
          parsed: {
            domain: 'example.com', registrar: { name: 'Example Registrar' }, abuse: { email: 'abuse@example.com', abuseContactOf: 'publisher' },
            nameservers: ['ns1.example.com'], nameserversTruncated: false,
          },
        }),
        buildWhoisChain: async () => [],
        onSourceSettled({ source }: { source: string }) {
          if (source === 'rdap') t.mock.timers.tick(1_000);
        },
      });
      const now = new Date().toISOString();
      const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
      assert.ok(full.ok);
      const view = buildLookupRouteAnalysis({
        result: full.value, lookupView: createLookupViewModel(full.value), now, profile: null,
        task: 'general', completedLookupDepth: 'deep',
      });
      const saved = parseSavedLookupDocument(serializeCliLookupDocument(
        buildCliLookupDocument(target, classifiedDomain, result, now, 'deep'),
      ));
      const control = domainControlObservationFromSavedLookup(saved);
      const recheck = projectSavedLookupDnsChangeObservation(saved);
      assert.equal(full.value.rdap.fetchedAt, fetchedAt, 'the original still records the supplied time');
      assert.equal(result.diagnostics.rdap.fetchedAt, expected);
      assert.equal(result.registryInsights?.publications.find(item => item.source === 'registry_rdap')?.observedAt, expected);
      assert.equal(view.abuseRecipientResolution.recipients.find(item => item.kind === 'registry')?.observedAt, expected ?? undefined, 'no route without a usable time');
      assert.equal(view.lookupAssetGraph.edges.find(edge => edge.kind === 'registered-via')?.observedAt, expected);
      assert.equal(savedLookupStamps(saved).find(item => item.source === 'rdap')?.observedAt, expected);
      assert.equal(control.fields.find(item => item.id === 'registry_nameservers')?.observedAt, expected);
      assert.equal(recheck?.registryNs.observedAt, expected);
      assert.equal(recheck?.registryDs.observedAt, expected);
      assert.equal(recheck?.registryNs.complete, expected !== null);
      if (expected) {
        const legacy = { ...saved, diagnostics: { ...saved.diagnostics, rdap: { status: 'partial' } } };
        assert.equal(savedLookupStamps(legacy).find(item => item.source === 'rdap')?.observedAt, expected);
        assert.equal(recoveryPublication('example.com', legacy.rdap, legacy.diagnostics.rdap, now)?.observedAt, expected);
        const conflicting = {
          ...saved,
          diagnostics: { ...saved.diagnostics, rdap: { status: 'success', fetchedAt: '2026-08-02T00:00:05.999Z' } },
        };
        assert.equal(savedLookupStamps(conflicting).find(item => item.source === 'rdap')?.observedAt, null);
        assert.equal(recoveryPublication('example.com', conflicting.rdap, conflicting.diagnostics.rdap, now), null);
        const conflictingDns = projectSavedLookupDnsChangeObservation(conflicting);
        assert.equal(conflictingDns?.registryNs.observedAt, null);
        assert.equal(conflictingDns?.registryDs.complete, false);
        assert.equal(buildCliLookupBrief(JSON.stringify(conflicting), now).sourceHealth.find(s => s.id === 'rdap')?.observedAt, null);
        const copy = buildLookupEvidence(conflicting, { generatedAt: now });
        validateLookupEvidenceArtifactStructure(copy);
        assert.equal(copy.sources.rdap.fetchedAt, null);
        assert.equal(copy.diagnostics.rdap.timeStatus, 'rejected');
        assert.equal(copy.diagnostics.rdap.status, 'partial');
      }
      const portable = buildLookupEvidence(full.value, { generatedAt: now });
      for (const document of [saved, portable]) {
        const recovery = await runLookupEvidenceReplayOperation({ kind: 'recovery', file: new Blob([JSON.stringify(document)]) });
        if (expected) {
          assert.equal(recovery.kind, 'recovery');
          assert.equal(recovery.result.observedAt, expected);
        } else {
          assert.equal(recovery.kind, 'error');
          assert.match(recovery.detail, /dated registry publication/u);
        }
      }
    }
  });

  test('registry RDAP clocks are checked at collection in progress, receipts, Lookup and Bulk', async t => {
    const collectedAt = '2026-08-02T00:00:06.000Z';
    const createdDateIso = '2026-08-02T00:00:02.000Z';
    const expiryDateIso = '2027-08-13T04:00:00.000Z';
    const target = classifiedDomain.inputHostname!;
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(collectedAt) });
    for (const [fetchedAt, valid] of [
      [collectedAt, true],
      ['2026-08-02T10:00:06+10:00', true],
      ['2026-08-02T00:00:06.001Z', false],
      ['2026-02-30T00:00:00Z', false],
      [null, false],
    ] as const) {
      t.mock.timers.setTime(Date.parse(collectedAt));
      const settlements: { source: string; state: string }[] = [];
      const receipts: LookupCollectionReceipt[] = [];
      const collectors = {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => ({
          upstreamStatus: 200, fetchedAt, data: { ldhName: 'EXAMPLE.COM' },
          parsed: { domain: 'example.com', createdDateIso, expiryDateIso },
        }),
        buildWhoisChain: async () => [],
        onSourceSettled(value: typeof settlements[number]) {
          settlements.push(value);
          // The final response is assembled after the apparent fetch time.
          if (value.source === 'rdap') t.mock.timers.tick(1_000);
        },
        onCollectionReceipt: (receipt: LookupCollectionReceipt) => receipts.push(receipt),
      };
      const result = await runFullLookup(classifiedDomain, collectors);
      const state = valid ? 'success' : 'partial';
      assert.equal(result.availability.state, 'registered');
      assert.equal(result.availability.domainAgeDays, valid ? 0 : null);
      assert.equal(settlements.find(row => row.source === 'rdap')?.state, state);
      assert.equal(result.diagnostics.rdap.status, state);
      const receipt = receipts[0]?.sources.find(row => row.source === 'rdap');
      assert.equal(receipt?.settlement, state);
      assert.equal(receipt?.complete, valid);
      const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
      assert.ok(full.ok);
      const created = valid ? createdDateIso : null;
      const expires = valid ? expiryDateIso : null;
      assert.deepEqual(buildLookupLifecycleDates(full.value), { created, expires, updated: null });
      const savedAt = new Date().toISOString();
      const original = originalSourceRefreshFacts('rdap', { ...full.value, generatedAt: savedAt }, 'deep');
      assert.equal(original.find(row => row.field === 'registration.created')?.observedAt, valid ? collectedAt : null);
      const document = buildCliLookupDocument(target, classifiedDomain, result, savedAt, 'deep');
      const brief = buildCliLookupBrief(serializeCliLookupDocument(document), savedAt);
      assert.equal(brief.facts.find(fact => fact.id === 'created')?.value ?? null, created);
      assert.equal(brief.facts.find(fact => fact.id === 'expires')?.value ?? null, expires);
      await checkPublicationTime('rdap', full.value, brief, valid ? collectedAt : null);
      assert.equal(lookupStrictExitFindings(result).some(row => row.path === 'diagnostics.rdap.status'), !valid);
      const facts = buildLookupCheckpointFacts(full.value);
      for (const field of ['registration.created', 'registration.expires']) {
        const fact = facts.find(item => item.field === field);
        assert.equal(fact?.source, 'Registry RDAP');
        assert.equal(fact?.completeness === 'complete', valid);
        assert.equal(fact?.observedAt, valid ? collectedAt : null);
      }
      t.mock.timers.setTime(Date.parse(collectedAt));
      const compact = parseCompactLookupHttpResponse(createLookupHttpResponse(
        target, classifiedDomain, await runCompactLookup(classifiedDomain, { ...collectors, fast: true, compact: true }),
      ), target);
      assert.ok(compact.ok);
      const row = normalizeBulkScanResult(compact.value, { targetDomain: target, mode: 'fast', profile: null, candidate: null });
      assert.deepEqual([row.saved.createdDate, row.saved.expiryDate], [created, expires]);
    }
  });

  test('undated WHOIS replies cannot supply lifecycle dates or complete a collection', async t => {
    const now = '2026-08-02T00:00:06.000Z';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    const target = classifiedDomain.inputHostname!;
    const positive = 'Domain Name: EXAMPLE.COM\nCreation Date: 2026-07-20T00:00:00Z\nRegistry Expiry Date: 2027-08-13T04:00:00Z';
    const discovery = { server: 'whois.iana.org', response: 'refer: whois.registry.example' };
    const registry = { server: 'whois.registry.example', response: positive };
    for (const [chain, state] of [
      [[discovery, registry], 'registered'],
      [[{ ...discovery, queriedAt: now }, registry], 'registered'],
      [[discovery, registry, { server: 'whois.registrar.example', error: 'timeout' }], 'registered'],
      [[discovery, { ...registry, response: 'No match for EXAMPLE.COM.' }], 'available'],
    ] as const) {
      const settlements: { source: string; state: string }[] = [];
      const receipts: LookupCollectionReceipt[] = [];
      const collectors = {
        featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
        fetchRdapRecord: async () => null,
        buildWhoisChain: async () => chain,
        onSourceSettled: (value: typeof settlements[number]) => settlements.push(value),
        onCollectionReceipt: (receipt: LookupCollectionReceipt) => receipts.push(receipt),
      };
      const result = await runFullLookup(classifiedDomain, collectors);
      assert.equal(result.availability.state, state);
      assert.equal(result.diagnostics.whois.status, 'partial');
      assert.equal(settlements.find(item => item.source === 'whois')?.state, 'partial');
      assert.equal(receipts[0]?.sources.find(item => item.source === 'whois')?.complete, false);
      assert.equal(result.diagnostics.whois.queriedAt, null);
      assert.equal(result.availability.domainAgeDays ?? null, null);
      const document = buildCliLookupDocument(target, classifiedDomain, result, now, 'deep');
      const brief = buildCliLookupBrief(serializeCliLookupDocument(document), now);
      assert.ok(!brief.facts.some(fact => fact.id === 'created' || fact.id === 'expires'));
      assert.ok(lookupStrictExitFindings(result).some(row => row.path === 'diagnostics.whois.status'));
      const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
      assert.ok(full.ok);
      assert.deepEqual(buildLookupLifecycleDates(full.value), { created: null, expires: null, updated: null });
      const evidence = buildLookupEvidence(full.value, { generatedAt: now });
      assert.equal(evidence.sources.whois.queriedAt, null);
      const compact = parseCompactLookupHttpResponse(createLookupHttpResponse(
        target, classifiedDomain, await runCompactLookup(classifiedDomain, { ...collectors, compact: true }),
      ), target);
      assert.ok(compact.ok);
      const row = normalizeBulkScanResult(compact.value, { targetDomain: target, mode: 'deep', profile: null, candidate: null });
      assert.deepEqual([row.saved.availability, row.saved.createdDate, row.saved.expiryDate], [state, null, null]);
    }
  });

  test('a registry query after collection remains partial even when the browser is ahead', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-08-02T00:00:06Z') });
    const target = classifiedDomain.inputHostname!;
    const settlements: { source: string; state: string }[] = [];
    const collectors = {
      featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [
        { server: 'whois.iana.org', queriedAt: '2026-08-02T00:00:01Z', response: 'refer: whois.registry.example' },
        { server: 'whois.registry.example', queriedAt: '2026-08-02T00:00:07Z',
          response: 'Domain Name: EXAMPLE.COM\nCreation Date: 2026-08-02T00:00:02Z\nRegistry Expiry Date: 2027-08-13T04:00:00Z' },
      ],
      onSourceSettled: (value: typeof settlements[number]) => settlements.push(value),
    };
    const result = await runFullLookup(classifiedDomain, collectors);
    assert.equal(result.availability.domainAgeDays, null);
    assert.equal(settlements.find(row => row.source === 'whois')?.state, 'partial');
    assert.equal(result.diagnostics.whois.status, 'partial');
    const full = parseLookupHttpResponse(createLookupHttpResponse(target, classifiedDomain, result));
    assert.ok(full.ok);
    const compact = parseCompactLookupHttpResponse(createLookupHttpResponse(
      target, classifiedDomain, await runCompactLookup(classifiedDomain, { ...collectors, compact: true }),
    ), target);
    assert.ok(compact.ok);
    t.mock.timers.tick(2_000);
    assert.deepEqual(buildLookupLifecycleDates(full.value), { created: null, expires: null, updated: null });
    const checkpoint = buildLookupCheckpointFacts(full.value);
    for (const field of ['registration.created', 'registration.expires']) {
      const fact = checkpoint.find(item => item.field === field);
      assert.equal(fact?.sourceState, 'partial');
      assert.equal(fact?.observedAt, null);
      assert.equal(fact?.completeness, 'unknown');
    }
    const row = normalizeBulkScanResult(compact.value, { targetDomain: target, mode: 'deep', profile: null, candidate: null });
    assert.deepEqual([row.saved.createdDate, row.saved.expiryDate], [null, null]);
    assert.ok(row.sourceCoverage.some(item => item.source === 'whois' && item.state === 'partial'));
  });

  test('returns an availability-only payload for compact bulk lookups', async () => {
    const result = await runCompactLookup(classifiedDomain, {
      compact: true,
      fetchRdapRecord: async () => ({
        fetchedAt: '2026-01-01T00:00:00.000Z',
        rdapServer: 'https://rdap.example/domain/example.com',
        upstreamStatus: 200,
        data: { large: 'raw RDAP body' },
        parsed: { domain: 'EXAMPLE.COM' },
      }),
      buildWhoisChain: async () => [{ server: 'whois.example', response: 'large raw WHOIS body' }],
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        assert.equal(options.includeCredentialSurfaceProfile, false);
        assert.equal(options.observationHostname, undefined);
        assert.equal(options.includePublicationMetadata, false);
        assert.equal(options.includeDeliveryMetadata, false);
        assert.equal(options.includeStructuredDataIdentity, false);
        assert.equal(options.includeTechnologyProfile, true);
        assert.equal(options.includeSecurityPosture, false);
        assert.equal(options.includeExtendedDnsContext, false);
        assert.equal(options.includeInheritedCaa, false);
        return {
          state: 'registered', confidence: 'high', registrar: 'Example Registrar',
          credentialSurfaceProfile: { source: 'html', inputs: { classifiedCount: 1 } },
          structuredDataIdentity: { source: 'html', entities: [{ name: 'must be omitted' }] },
          technologyProfile: {
            source: 'derived',
            status: 'success',
            findings: [{ id: 'shop-platform', name: 'Must be omitted' }],
          },
          tls: {
            source: 'tls',
            status: 'success',
            certificate: {
              issuer: { commonNames: ['Example Issuing CA'] },
              publicKey: { fingerprintSha256: 'a'.repeat(64) },
            },
          },
          pageRoleProfile: { source: 'derived', primaryRole: 'authentication' },
          pageIdentity: { source: 'html', publicationMetadata: pagePublicationMetadataFixture() },
          http: { source: 'http', response: { status: 200, deliveryMetadata: httpDeliveryMetadataFixture() } },
          clientBehaviorProfile: { source: 'derived', indicators: [{ id: 'browser_storage' }] },
          securityPosture: { source: 'derived', findings: [{ label: 'must be omitted' }] },
        };
      },
    });

    const compactAvailability = recordValue(result.availability);
    assert.deepEqual(compactAvailability.registrar, 'Example Registrar');
    assert.equal(result.diagnostics.rdap.status, 'success');
    assert.equal(Object.hasOwn(result, 'rdap'), false);
    assert.equal(Object.hasOwn(result, 'whois'), false);
    assert.equal(Object.hasOwn(result.availability, 'technologyProfile'), false);
    assert.equal(Object.hasOwn(result.availability, 'credentialSurfaceProfile'), false);
    assert.equal(Object.hasOwn(result.availability, 'structuredDataIdentity'), false);
    assert.equal(Object.hasOwn(result.availability, 'pageRoleProfile'), false);
    assert.equal(Object.hasOwn(result.availability, 'clientBehaviorProfile'), false);
    assert.equal(Object.hasOwn(result.availability, 'securityPosture'), false);
    assert.equal(Object.hasOwn(recordValue(result.availability.pageIdentity), 'publicationMetadata'), false);
    assert.equal(Object.hasOwn(recordValue(recordValue(result.availability.http).response), 'deliveryMetadata'), false);
    assert.deepEqual(compactAvailability.bulkComparison, {
      version: 1,
      technology: { state: 'success', ids: ['shop-platform'], truncated: false },
      tls: {
        state: 'success',
        issuerLabel: 'Example Issuing CA',
        spkiSha256: 'a'.repeat(64),
      },
    });
  });

  test('does not add comparison evidence or technology analysis to compact Fast lookups', async () => {
    const result = await runCompactLookup(classifiedDomain, {
      fast: true,
      compact: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        assert.equal(options.includeTechnologyProfile, false);
        assert.equal(options.includePublicationMetadata, false);
        assert.equal(options.includeDeliveryMetadata, false);
        return {
          state: 'unknown',
          confidence: 'low',
          technologyProfile: {
            status: 'success',
            findings: [{ id: 'must-not-be-retained' }],
          },
        };
      },
    });

    assert.equal(Object.hasOwn(result.availability, 'bulkComparison'), false);
    assert.equal(Object.hasOwn(result.availability, 'technologyProfile'), false);
    assert.equal(Object.hasOwn(result, 'registrarStanding'), false);
  });

  test('adds an exact local SSLBL comparison only to deep non-compact domain lookups', async () => {
    let inspections = 0;
    const inspector = (tls: unknown, options: { snapshot?: unknown; now?: unknown } = {}) => {
      inspections += 1;
      assert.deepEqual(tls, { certificate: { fingerprintSha1: 'a'.repeat(40) } });
      assert.equal(options.snapshot, 'fixture-snapshot');
      assert.equal(options.now, '2026-07-29T10:00:00.000Z');
      return {
        sslblVersion: 1 as const,
        source: 'sslbl' as const,
        status: 'success' as const,
        verdict: 'listed' as const,
        complete: true,
        observedAt: '2026-07-29T10:00:00.000Z',
        fingerprintSha1: 'a'.repeat(40),
        referenceUrl: `https://sslbl.abuse.ch/ssl-certificates/sha1/${'a'.repeat(40)}/`,
        snapshot: {
          sourceUpdatedAt: '2026-07-29T08:00:00.000Z',
          generatedAt: '2026-07-29T08:05:00.000Z',
          ageSeconds: 7200,
          entryCount: 1,
          digestSha256: 'b'.repeat(64),
        },
        detail: 'Exact local match.',
        limitations: ['A match is not attribution.'],
      };
    };
    const common = {
      fetchRdapRecord: async () => null,
      fetchRegistrarRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({
        state: 'registered',
        confidence: 'medium',
        tls: { certificate: { fingerprintSha1: 'a'.repeat(40) } },
      }),
      collectObservedNetworkContext: async () => null,
      inspectSslblCertificate: inspector,
      sslblSnapshot: 'fixture-snapshot',
      sslblNow: '2026-07-29T10:00:00.000Z',
    };
    const deep = await runFullLookup(classifiedDomain, common);
    assert.equal(deep.sslbl?.verdict, 'listed');
    assert.equal(deep.diagnostics.sslbl?.status, 'success');

    const fast = await runFullLookup(classifiedDomain, { ...common, fast: true });
    const compact = await runCompactLookup(classifiedDomain, { ...common, compact: true });
    assert.equal(Object.hasOwn(fast, 'sslbl'), false);
    assert.equal(Object.hasOwn(fast.diagnostics, 'sslbl'), false);
    assert.equal(Object.hasOwn(compact, 'sslbl'), false);
    assert.equal(Object.hasOwn(compact.diagnostics, 'sslbl'), false);
    assert.equal(inspections, 1);
  });

  test('records bounded settle timing only for deep non-compact source branches', async () => {
    let clock = 0;
    const now = () => {
      clock += 5;
      return clock;
    };
    const result = await runFullLookup(classifiedDomain, {
      now,
      fetchRdapRecord: async () => { throw new Error('RDAP timed out'); },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        await assert.rejects(options.rdapRecordPromise, /timed out/);
        await options.whoisChainPromise;
        return { state: 'unknown', confidence: 'low' };
      },
      collectObservedNetworkContext: async () => ({
        contextVersion: 1,
        status: 'unsupported',
        detail: 'No eligible public endpoint address was observed.',
      }),
    });

    assert.equal(result.diagnostics.version, 8);
    assert.deepEqual(result.diagnostics.timing, {
      version: 1,
      totalMs: 45,
      sources: [
        { source: 'rdap', outcome: 'rejected', durationMs: 15, completedAfterMs: 20 },
        { source: 'whois', outcome: 'fulfilled', durationMs: 15, completedAfterMs: 25 },
        { source: 'domain_evidence', outcome: 'fulfilled', durationMs: 15, completedAfterMs: 30 },
        { source: 'network_context', outcome: 'fulfilled', durationMs: 5, completedAfterMs: 40 },
      ],
    });

    const ordinaryOptions = {
      now,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'unknown', confidence: 'low' }),
    };
    const fast = await runFullLookup(classifiedDomain, { ...ordinaryOptions, fast: true });
    const compact = await runCompactLookup(classifiedDomain, { ...ordinaryOptions, compact: true });
    for (const compatible of [fast, compact]) {
      assert.equal(compatible.diagnostics.version, 7);
      assert.equal(Object.hasOwn(compatible.diagnostics, 'timing'), false);
    }
  });

  test('adds one separately attributed reverse-DNS observation only to deep public-IP lookups', async () => {
    let reverseDnsCalls = 0;
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      collectReverseDnsIntelligence: async (address: string) => {
        reverseDnsCalls += 1;
        assert.equal(address, '192.0.2.10');
        return {
          version: 1,
          status: 'success',
          observedAt: '2026-07-27T00:00:00.000Z',
          scanMode: 'deep',
          source: 'reverse_dns',
          durationMs: 5,
          complete: true,
          truncated: false,
          limitations: ['PTR is non-authoritative context.'],
          diagnostics: {
            ptr: { status: 'success', error: null, truncated: false, discarded: 0 },
          },
          records: { ptr: ['ptr.example.test'] },
        };
      },
    };
    const classifiedIp: IpQuery = { type: 'ipv4', value: '192.0.2.10' };
    const deep = await runFullLookup(classifiedIp, common);
    const reverseDns = requiredValue(deep.reverseDns);
    const timing = requiredValue(deep.diagnostics.timing);

    assert.equal(reverseDnsCalls, 1);
    assert.equal(reverseDns.status, 'success');
    assert.deepEqual(reverseDns.records.ptr, ['ptr.example.test']);
    assert.deepEqual(deep.availability, { applicable: false, type: 'ipv4' });
    assert.deepEqual(deep.diagnostics.reverseDns, {
      status: 'success',
      observedAt: '2026-07-27T00:00:00.000Z',
      complete: true,
      truncated: false,
    });
    assert.equal(
      timing.sources.some((source) => source.source === 'reverse_dns'),
      true,
    );

    const fast = await runFullLookup(classifiedIp, { ...common, fast: true });
    const compact = await runCompactLookup(classifiedIp, { ...common, compact: true });
    const asn = await runFullLookup({ type: 'asn', value: '64496' }, common);
    assert.equal(reverseDnsCalls, 1);
    for (const result of [fast, compact, asn]) {
      assert.equal(Object.hasOwn(result, 'reverseDns'), false);
      assert.equal(Object.hasOwn(result.diagnostics, 'reverseDns'), false);
    }
  });

  test('keeps disabled reverse DNS explicit without calling the collector', async () => {
    let reverseDnsCalls = 0;
    const result = await runFullLookup({ type: 'ipv6', value: '2001:db8::10' }, {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      collectReverseDnsIntelligence: async () => {
        reverseDnsCalls += 1;
        throw new Error('must not run');
      },
      featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_DNS_INTELLIGENCE: '1' }),
    });

    assert.equal(reverseDnsCalls, 0);
    assert.equal(requiredValue(result.reverseDns).status, 'skipped');
    assert.equal(requiredValue(result.reverseDns).complete, false);
    assert.equal(requiredValue(result.diagnostics.reverseDns).status, 'skipped');
  });

  test('adds non-authoritative registry-access context without changing source work or availability', async () => {
    const classifiedEs: Extract<ClassifiedQuery, { type: 'domain' }> = {
      type: 'domain', value: 'example.es', inputHostname: 'example.es',
      registrableDomain: 'example.es', isSubdomain: false,
    };
    const calls = { rdap: 0, whois: 0, availability: 0 };
    const availability = { state: 'unknown', confidence: 'low', detail: 'Registry sources were inconclusive.' };
    const result = await runFullLookup(classifiedEs, {
      fetchRdapRecord: async () => { calls.rdap += 1; return null; },
      buildWhoisChain: async () => { calls.whois += 1; return []; },
      checkDomainAvailability: async () => { calls.availability += 1; return availability; },
    });

    assert.deepEqual(calls, { rdap: 1, whois: 1, availability: 1 });
    assert.deepEqual(result.availability, {
      applicable: true, ...availability, domain: 'example.es',
    });
    assert.equal(result.diagnostics.version, 8);
    assert.deepEqual(result.diagnostics.registryAccess, {
      suffix: 'es', coverageState: 'access_documented',
      whoisAccessProfile: 'source-ip-authorization-required',
      rdapAccessProfile: 'no-iana-service',
      officialLookupUrl: 'https://www.dominios.es/es',
      limitation: 'The registry WHOIS service requires advance source-IP authorisation. A failed or unavailable query is not evidence that the domain is unregistered.',
      authority: 'context_only',
    });
  });

  test('omits registry-access context from compact and ordinary lookup diagnostics', async () => {
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'unknown', confidence: 'low' }),
    };
    const classifiedVn: Extract<ClassifiedQuery, { type: 'domain' }> = {
      type: 'domain', value: 'example.vn', inputHostname: 'example.vn',
      registrableDomain: 'example.vn', isSubdomain: false,
    };
    const compact = await runCompactLookup(classifiedVn, { ...common, compact: true });
    const ordinary = await runFullLookup(classifiedDomain, common);
    assert.equal(Object.hasOwn(compact.diagnostics, 'registryAccess'), false);
    assert.equal(Object.hasOwn(ordinary.diagnostics, 'registryAccess'), false);
  });

  test('fast lookups skip WHOIS while reusing RDAP for availability', async () => {
    const rdapRecord = {
      rdapServer: 'https://rdap.example/domain/example.com',
      upstreamStatus: 200,
      parsed: { domain: 'EXAMPLE.COM' },
    };
    let whoisCalls = 0;
    const result = await runFullLookup(classifiedDomain, {
      fast: true,
      fetchRdapRecord: async () => rdapRecord,
      buildWhoisChain: async () => { whoisCalls += 1; return []; },
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        assert.equal(await options.rdapRecordPromise, rdapRecord);
        assert.equal(await options.whoisChainPromise, null);
        assert.equal(options.includeCredentialSurfaceProfile, false);
        assert.equal(options.includeStructuredDataIdentity, false);
        return { state: 'registered', confidence: 'high' };
      },
    });
    assert.equal(whoisCalls, 0);
    assert.equal(registrarRdapResult(result).status, 'skipped');
    assert.equal(requiredValue(result.diagnostics.rdap.registrar).status, 'skipped');
    assert.equal(result.diagnostics.whois.status, 'skipped');
    assert.equal(result.diagnostics.whois.errorCode, null);
    assert.deepEqual(result.whois, { skipped: true, detail: 'WHOIS is omitted in fast RDAP-only mode.' });
  });

  test('adds registrar RDAP only to deep non-compact domain lookups', async () => {
    const rdapRecord = {
      rdapServer: 'https://registry.example/domain/example.com',
      upstreamStatus: 200,
      parsed: { domain: 'EXAMPLE.COM', links: [] },
    };
    let registrarCalls = 0;
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => rdapRecord,
      fetchRegistrarRdapRecord: async (domain: string, record: unknown) => {
        registrarCalls += 1;
        assert.equal(domain, 'example.com');
        assert.equal(record, rdapRecord);
        return {
          status: 'success',
          detail: null,
          endpoint: 'https://registrar.example/domain/example.com',
          transportSecurity: 'https',
          upstreamStatus: 200,
          fetchedAt: '2026-07-14T00:00:00.000Z',
          data: { ldhName: 'EXAMPLE.COM' },
          parsed: { domain: 'EXAMPLE.COM', entitiesByRole: {} },
          attempt: { outcome: 'success', selected: true },
        };
      },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
    });

    assert.equal(registrarCalls, 1);
    assert.equal(registrarRdapResult(result).status, 'success');
    assert.equal(successfulRdap(result).parsed, rdapRecord.parsed);
    assert.equal(result.diagnostics.version, 8);
    assert.deepEqual(result.diagnostics.rdap.registrar, {
      status: 'success',
      endpoint: 'https://registrar.example/domain/example.com',
      transportSecurity: 'https',
      httpStatus: 200,
      fetchedAt: '2026-07-14T00:00:00.000Z',
      timeStatus: 'accepted',
      attempt: { outcome: 'success', selected: true },
    });
  });

  test('adds one separately attributed IP RDAP enrichment without changing availability', async () => {
    const calls: Array<[string, string]> = [];
    const availability = {
      state: 'registered',
      confidence: 'high',
      tls: {
        source: 'tls',
        status: 'success',
        connectedAddress: '93.184.216.34',
      },
      dns: {
        source: 'dns',
        status: 'success',
        records: { a: ['11.22.33.44'], aaaa: [] },
        diagnostics: { a: { status: 'success' }, aaaa: { status: 'success' } },
      },
    };
    const availabilityBefore = structuredClone(availability);
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async (type: string, value: string) => {
        calls.push([type, value]);
        if (type === 'domain') return {
          rdapServer: 'https://registry.example/domain/example.com',
          transportSecurity: 'https',
          upstreamStatus: 200,
          parsed: { domain: 'EXAMPLE.COM', links: [] },
        };
        return {
          rdapServer: `https://network.example/ip/${value}`,
          transportSecurity: 'https',
          upstreamStatus: 200,
          fetchedAt: '2026-07-22T00:00:00.000Z',
          attempts: [{
            endpoint: `https://network.example/ip/${value}`,
            transportSecurity: 'https', status: 200, outcome: 'success', detail: null, selected: true,
          }],
          parsed: {
            handle: 'NET-EXAMPLE', name: 'Example edge network',
            startAddress: '93.184.216.0', endAddress: '93.184.216.255',
            cidrs: ['93.184.216.0/24'], country: 'AU', networkType: 'ALLOCATED',
            org: { name: 'Example network holder' },
            lifecycle: { databaseUpdatedDateIso: '2026-07-21T00:00:00.000Z' },
          },
        };
      },
      fetchRegistrarRdapRecord: async () => ({ status: 'unsupported' }),
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => availability,
    });

    assert.deepEqual(calls, [
      ['domain', 'example.com'],
      ['ipv4', '93.184.216.34'],
    ]);
    assert.deepEqual(availability, availabilityBefore);
    assert.equal(result.availability.state, 'registered');
    const networkContext = requiredValue(result.networkContext);
    const network = recordValue(networkContext.network);
    assert.equal(networkContext.status, 'success');
    assert.deepEqual(networkContext.endpoint, {
      address: '93.184.216.34', family: 4, selectedFrom: 'tls_connection',
    });
    assert.equal(network.holder, 'Example network holder');
    assert.equal(requiredValue(Array.isArray(network.cidrs) ? network.cidrs[0] : undefined), '93.184.216.0/24');
    assert.equal(result.diagnostics.version, 8);
    assert.deepEqual(result.diagnostics.network, {
      status: 'success',
      address: '93.184.216.34',
      family: 4,
      addressSource: 'tls_connection',
      endpoint: 'https://network.example/ip/93.184.216.34',
      transportSecurity: 'https',
      httpStatus: 200,
      fetchedAt: '2026-07-22T00:00:00.000Z',
      attempts: [{
        endpoint: 'https://network.example/ip/93.184.216.34',
        transportSecurity: 'https', status: 200, outcome: 'success', detail: null, selected: true,
      }],
    });
  });

  test('never adds observed network context to fast, compact, disabled, or non-domain lookups', async () => {
    let networkCalls = 0;
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({
        state: 'registered', confidence: 'high',
        tls: { source: 'tls', status: 'success', connectedAddress: '93.184.216.34' },
      }),
      collectObservedNetworkContext: async () => {
        networkCalls += 1;
        throw new Error('must not run');
      },
    };
    const fast = await runFullLookup(classifiedDomain, { ...common, fast: true });
    const compact = await runCompactLookup(classifiedDomain, { ...common, compact: true });
    const rdapDisabled = await runFullLookup(classifiedDomain, {
      ...common,
      featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_RDAP: '1' }),
    });
    const availabilityDisabled = await runFullLookup(classifiedDomain, {
      ...common,
      featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_AVAILABILITY: '1' }),
    });
    const ip = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, common);

    assert.equal(networkCalls, 0);
    for (const result of [fast, compact, rdapDisabled, availabilityDisabled, ip]) {
      assert.equal(Object.hasOwn(result, 'networkContext'), false);
      assert.equal(Object.hasOwn(result.diagnostics, 'network'), false);
    }
  });

  test('adds security.txt only when explicitly requested and keeps it outside availability', async () => {
    const availability = { state: 'registered', confidence: 'high' };
    const before = structuredClone(availability);
    let securityCalls = 0;
    const result = await runFullLookup(classifiedDomain, {
      securityTxt: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => availability,
      collectSecurityTxt: async (hostname: string) => {
        securityCalls += 1;
        assert.equal(hostname, 'login.example.com');
        return {
          securityTxtVersion: 1, version: 1, state: 'present', status: 'success',
          observedAt: '2026-07-22T01:00:00.000Z', scanMode: 'deep', source: 'security_txt',
          durationMs: 9, complete: true, truncated: false, limitations: [], diagnostics: {},
          detail: 'A current security disclosure file was published for this hostname.',
          requestedUrl: 'https://login.example.com/.well-known/security.txt',
          finalUrl: 'https://login.example.com/.well-known/security.txt', httpStatus: 200,
          redirectCount: 0, contacts: ['mailto:security@example.com'], policies: [],
          encryption: [], canonical: [], preferredLanguages: ['en'], expiresAt: '2027-01-01T00:00:00.000Z',
          signed: false, canonicalMatches: null,
        };
      },
    });

    assert.equal(securityCalls, 1);
    assert.deepEqual(availability, before);
    assert.equal(result.availability.state, 'registered');
    assert.equal(requiredValue(result.securityTxt).state, 'present');
    assert.deepEqual(requiredValue(result.diagnostics.securityTxt), {
      status: 'success', state: 'present',
      endpoint: 'https://login.example.com/.well-known/security.txt',
      httpStatus: 200, observedAt: '2026-07-22T01:00:00.000Z', complete: true, truncated: false,
    });
  });

  test('does not request security.txt by default or in ineligible lookup modes', async () => {
    let securityCalls = 0;
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      collectSecurityTxt: async () => {
        securityCalls += 1;
        throw new Error('must not run');
      },
    };
    const ordinary = await runFullLookup(classifiedDomain, common);
    const fast = await runFullLookup(classifiedDomain, { ...common, securityTxt: true, fast: true });
    const compact = await runCompactLookup(classifiedDomain, { ...common, securityTxt: true, compact: true });
    const disabled = await runFullLookup(classifiedDomain, {
      ...common,
      securityTxt: true,
      featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_WEBSITE_PROBE: '1' }),
    });
    const ip = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, { ...common, securityTxt: true });

    assert.equal(securityCalls, 0);
    for (const result of [ordinary, fast, compact, disabled, ip]) {
      assert.equal(Object.hasOwn(result, 'securityTxt'), false);
      assert.equal(Object.hasOwn(result.diagnostics, 'securityTxt'), false);
    }
  });

  test('keeps an unexpected security.txt failure as explicit neutral source health', async () => {
    const result = await runFullLookup(classifiedDomain, {
      securityTxt: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      collectSecurityTxt: async () => { throw new Error('fixture collector failure'); },
    });

    assert.equal(result.availability.state, 'registered');
    const securityTxt = requiredValue(result.securityTxt);
    assert.equal(securityTxt.state, 'unavailable');
    assert.equal(securityTxt.status, 'error');
    assert.match(securityTxt.detail, /fixture collector failure/u);
    assert.equal(requiredValue(result.diagnostics.securityTxt).state, 'unavailable');
  });

  test('registrar not_found remains diagnostic and cannot alter availability', async () => {
    const availability = { state: 'registered', confidence: 'high', registrar: 'Registry value' };
    const rdapRecord = {
      fetchedAt: '2026-07-14T00:00:00.000Z',
      rdapServer: 'https://registry.example/domain/example.com',
      upstreamStatus: 200,
      parsed: { domain: 'EXAMPLE.COM', links: [] },
    };
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => rdapRecord,
      fetchRegistrarRdapRecord: async () => ({
        status: 'not_found', detail: 'No object', endpoint: 'https://registrar.example/domain/example.com',
        transportSecurity: 'https', upstreamStatus: 404, fetchedAt: '2026-07-14T00:00:00.000Z',
        data: { errorCode: 404 }, parsed: null, attempt: { outcome: 'not_found', selected: true },
      }),
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => availability,
    });
    assert.deepEqual(
      result.availability,
      { applicable: true, ...availability, domain: 'example.com' }
    );
    assert.equal(registrarRdapResult(result).status, 'not_found');
    assert.equal(result.diagnostics.rdap.status, 'success');
  });

  test('omits registrar follow-up for compact, disabled, and non-domain lookups', async () => {
    const rdapRecord = {
      rdapServer: 'https://registry.example/domain/example.com',
      upstreamStatus: 200,
      parsed: { domain: 'EXAMPLE.COM', links: [] },
    };
    let registrarCalls = 0;
    const common = {
      fetchRdapRecord: async () => rdapRecord,
      fetchRegistrarRdapRecord: async () => { registrarCalls += 1; },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
    };
    const compact = await runCompactLookup(classifiedDomain, { ...common, compact: true });
    const disabled = await runFullLookup(classifiedDomain, {
      ...common,
      featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_RDAP: '1' }),
    });
    const ip = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, common);
    assert.equal(registrarCalls, 0);
    assert.equal(Object.hasOwn(compact.diagnostics.rdap, 'registrar'), false);
    assert.equal(Object.hasOwn(disabled.rdap, 'registrarRdap'), false);
    assert.equal(Object.hasOwn(ip.rdap, 'registrarRdap'), false);
  });

  test('adds archived provider intelligence only to an explicit deep non-compact domain lookup', async () => {
    let intelligenceCalls = 0;
    const providerResult = {
      schema: 'whoisleuth.threat-intelligence-result',
      version: 1,
      provider: { id: 'fixture_provider', label: 'Fixture provider' },
      target: { type: 'domain', value: 'example.com', exposure: 'registrable_domain' },
      state: 'not_found',
      detail: 'No fixture record.',
      upstreamStatus: 200,
      retryAfterSeconds: null,
      findings: [],
      observation: { status: 'not_found', limitations: ['No match is neutral.'] },
    };
    const result = await runFullLookup(classifiedDomain, {
      externalIntelligence: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupUrlscanDomain: async (domain: string) => {
        intelligenceCalls += 1;
        assert.equal(domain, 'example.com');
        return providerResult;
      },
    });
    assert.equal(intelligenceCalls, 1);
    assert.deepEqual(result.threatIntelligence, { version: 1, providers: [providerResult] });
    assert.equal(result.availability.state, 'registered');
    assert.equal(Object.hasOwn(result.diagnostics, 'threatIntelligence'), false);
  });

  test('never runs archived provider intelligence implicitly or in fast, compact, and non-domain paths', async () => {
    let intelligenceCalls = 0;
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupUrlscanDomain: async () => {
        intelligenceCalls += 1;
        throw new Error('must not run');
      },
    };
    const implicit = await runFullLookup(classifiedDomain, common);
    const fast = await runFullLookup(classifiedDomain, { ...common, fast: true, externalIntelligence: true });
    const compact = await runCompactLookup(classifiedDomain, { ...common, compact: true, externalIntelligence: true });
    const ip = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, {
      ...common,
      externalIntelligence: true,
    });
    assert.equal(intelligenceCalls, 0);
    assert.equal(Object.hasOwn(implicit, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(fast, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(compact, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(ip, 'threatIntelligence'), false);
  });

  test('keeps unexpected archived-provider failures as an explicit neutral source state', async () => {
    const result = await runFullLookup(classifiedDomain, {
      externalIntelligence: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupUrlscanDomain: async () => { throw new Error('secret provider failure'); },
    });
    const provider = requiredValue(requiredValue(result.threatIntelligence).providers[0]);
    assert.equal(provider.state, 'error');
    assert.deepEqual(provider.findings, []);
    assert.equal(JSON.stringify(provider).includes('secret provider failure'), false);
    assert.equal(result.availability.state, 'registered');
  });

  test('adds malware-host intelligence only to an explicit deep non-compact domain lookup', async () => {
    let malwareCalls = 0;
    const providerResult = {
      schema: 'whoisleuth.threat-intelligence-result',
      version: 1,
      provider: { id: 'fixture_malware', label: 'Fixture malware provider' },
      target: { type: 'domain', value: 'example.com', exposure: 'registrable_domain' },
      state: 'not_found',
      detail: 'No fixture record.',
      upstreamStatus: 200,
      retryAfterSeconds: null,
      findings: [],
      observation: { status: 'not_found', limitations: ['No match is neutral.'] },
    };
    const result = await runFullLookup(classifiedDomain, {
      malwareHostIntelligence: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupUrlhausDomain: async (domain: string) => {
        malwareCalls += 1;
        assert.equal(domain, 'example.com');
        return providerResult;
      },
    });
    assert.equal(malwareCalls, 1);
    assert.deepEqual(result.threatIntelligence, { version: 1, providers: [providerResult] });
    assert.equal(result.availability.state, 'registered');
  });

  test('keeps requested external providers ordered and neutral when one adapter fails', async () => {
    const archivedResult = {
      schema: 'whoisleuth.threat-intelligence-result', version: 1,
      provider: { id: 'fixture_archive', label: 'Fixture archive' },
      target: { type: 'domain', value: 'example.com', exposure: 'registrable_domain' },
      state: 'not_found', detail: 'No match.', upstreamStatus: 200, retryAfterSeconds: null,
      findings: [], observation: { status: 'not_found', limitations: [] },
    };
    const result = await runFullLookup(classifiedDomain, {
      externalIntelligence: true,
      malwareHostIntelligence: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupUrlscanDomain: async () => archivedResult,
      lookupUrlhausDomain: async () => { throw new Error('private upstream detail'); },
    });
    const threatIntelligence = requiredValue(result.threatIntelligence);
    assert.deepEqual(threatIntelligence.providers.map((provider) => provider.provider.id), [
      'fixture_archive',
      'urlhaus_host',
    ]);
    assert.equal(requiredValue(threatIntelligence.providers[1]).state, 'error');
    assert.equal(JSON.stringify(result).includes('private upstream detail'), false);
    assert.equal(result.availability.state, 'registered');
  });

  test('never runs malware-host intelligence implicitly or in fast, compact, and non-domain paths', async () => {
    let malwareCalls = 0;
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupUrlhausDomain: async () => {
        malwareCalls += 1;
        throw new Error('must not run');
      },
    };
    const implicit = await runFullLookup(classifiedDomain, common);
    const fast = await runFullLookup(classifiedDomain, { ...common, fast: true, malwareHostIntelligence: true });
    const compact = await runCompactLookup(classifiedDomain, { ...common, compact: true, malwareHostIntelligence: true });
    const ip = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, {
      ...common,
      malwareHostIntelligence: true,
    });
    assert.equal(malwareCalls, 0);
    assert.equal(Object.hasOwn(implicit, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(fast, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(compact, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(ip, 'threatIntelligence'), false);
  });

  test('adds malware-IOC intelligence only to an explicit deep non-compact domain lookup', async () => {
    let iocCalls = 0;
    const providerResult = {
      schema: 'whoisleuth.threat-intelligence-result', version: 1,
      provider: { id: 'fixture_ioc', label: 'Fixture IOC provider' },
      target: { type: 'domain', value: 'example.com', exposure: 'registrable_domain' },
      state: 'not_found', detail: 'No fixture record.', upstreamStatus: 200, retryAfterSeconds: null,
      findings: [], observation: { status: 'not_found', limitations: ['No match is neutral.'] },
    };
    const result = await runFullLookup(classifiedDomain, {
      malwareIocIntelligence: true,
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupThreatfoxDomain: async (domain: string) => {
        iocCalls += 1;
        assert.equal(domain, 'example.com');
        return providerResult;
      },
    });
    assert.equal(iocCalls, 1);
    assert.deepEqual(result.threatIntelligence, { version: 1, providers: [providerResult] });
    assert.equal(result.availability.state, 'registered');
  });

  test('never runs malware-IOC intelligence implicitly or in fast, compact, and non-domain paths', async () => {
    let iocCalls = 0;
    const common = {
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
      lookupThreatfoxDomain: async () => {
        iocCalls += 1;
        throw new Error('must not run');
      },
    };
    const implicit = await runFullLookup(classifiedDomain, common);
    const fast = await runFullLookup(classifiedDomain, { ...common, fast: true, malwareIocIntelligence: true });
    const compact = await runCompactLookup(classifiedDomain, { ...common, compact: true, malwareIocIntelligence: true });
    const ip = await runFullLookup({ type: 'ipv4', value: '192.0.2.1' }, {
      ...common, malwareIocIntelligence: true,
    });
    assert.equal(iocCalls, 0);
    assert.equal(Object.hasOwn(implicit, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(fast, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(compact, 'threatIntelligence'), false);
    assert.equal(Object.hasOwn(ip, 'threatIntelligence'), false);
  });

  test('converts registrar transient failures into an additive error source', async () => {
    const attempt = {
      endpoint: 'https://registrar.example/domain/example.com', transportSecurity: 'https',
      status: 429, outcome: 'rate_limited', detail: 'HTTP 429', selected: false,
    };
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => ({
        rdapServer: 'https://registry.example/domain/example.com',
        upstreamStatus: 200,
        parsed: { domain: 'EXAMPLE.COM', links: [] },
      }),
      fetchRegistrarRdapRecord: async () => {
        throw Object.assign(new Error('HTTP 429'), {
          registrarRdap: {
            status: 'error', detail: 'HTTP 429', endpoint: attempt.endpoint,
            transportSecurity: 'https', upstreamStatus: 429, fetchedAt: null, attempt,
          },
        });
      },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
    });
    assert.equal(registrarRdapResult(result).status, 'error');
    const registrarDiagnostic = requiredValue(result.diagnostics.rdap.registrar);
    assert.equal(registrarDiagnostic.status, 'error');
    assert.equal(recordValue(requiredValue(registrarDiagnostic.attempt)).outcome, 'rate_limited');
    assert.equal(result.availability.state, 'registered');
  });

  test('bounds unexpected registrar error detail before returning it', async () => {
    const result = await runFullLookup(classifiedDomain, {
      fetchRdapRecord: async () => ({
        rdapServer: 'https://registry.example/domain/example.com',
        upstreamStatus: 200,
        parsed: { domain: 'EXAMPLE.COM', links: [] },
      }),
      fetchRegistrarRdapRecord: async () => { throw new Error(`unexpected\n${'x'.repeat(500)}`); },
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => ({ state: 'registered', confidence: 'high' }),
    });
    const registrar = registrarRdapResult(result);
    assert.equal(registrar.status, 'error');
    assert.ok((registrar.detail?.length ?? 0) <= 240);
    assert.equal(/[\u0000-\u001f\u007f]/.test(registrar.detail ?? ''), false);
  });

  test('disabled RDAP and WHOIS sources are never called and remain explicit in diagnostics', async () => {
    let rdapCalls = 0;
    let whoisCalls = 0;
    const policy = networkFeaturePolicy({
      WHOISLEUTH_DISABLE_RDAP: '1',
      WHOISLEUTH_DISABLE_WHOIS: 'true',
    });
    const result = await runFullLookup(classifiedDomain, {
      featurePolicy: policy,
      fetchRdapRecord: async () => { rdapCalls += 1; throw new Error('must not run'); },
      buildWhoisChain: async () => { whoisCalls += 1; throw new Error('must not run'); },
      checkDomainAvailability: async (_domain: string, options: AvailabilityFixtureOptions) => {
        assert.equal(options.featurePolicy, policy);
        assert.equal(await options.rdapRecordPromise, null);
        assert.equal(await options.whoisChainPromise, null);
        return { state: 'unknown', confidence: 'low' };
      },
    });
    assert.equal(rdapCalls, 0);
    assert.equal(whoisCalls, 0);
    assert.equal(result.diagnostics.rdap.status, 'disabled');
    assert.equal(result.diagnostics.whois.status, 'disabled');
    assert.equal(result.diagnostics.rdap.errorCode, 'FEATURE_DISABLED');
    assert.match(skippedRdap(result).detail, /disabled by deployment policy/i);
    assert.match(requiredValue(result.whois.detail), /disabled by deployment policy/i);
  });

  test('disabled availability analysis is not invoked or presented as an observed result', async () => {
    let availabilityCalls = 0;
    const result = await runFullLookup(classifiedDomain, {
      featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_AVAILABILITY: 'on' }),
      fetchRdapRecord: async () => null,
      buildWhoisChain: async () => [],
      checkDomainAvailability: async () => { availabilityCalls += 1; },
    });
    assert.equal(availabilityCalls, 0);
    assert.equal(result.availability.disabled, true);
    assert.equal(result.availability.state, 'unknown');
    assert.equal(result.diagnostics.availability.status, 'disabled');
    assert.equal(result.diagnostics.availability.errorCode, 'FEATURE_DISABLED');
  });

  test('cancellation rejects promptly without assembling a partial final envelope', async () => {
    const controller = new AbortController();
    const never = () => new Promise<never>(() => {});
    const lookup = runUnifiedLookup(classifiedDomain, {
      signal: controller.signal,
      fetchRdapRecord: never,
      buildWhoisChain: never,
      checkDomainAvailability: never,
    });
    setImmediate(() => controller.abort());
    await assert.rejects(lookup, (error: unknown) => (
      error instanceof DOMException && error.name === 'AbortError'
    ));
  });
});
