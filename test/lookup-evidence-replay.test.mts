import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { buildCliLookupEvidenceView, formatCliLookupEvidenceView } from '../cli/lookup-evidence-replay.mts';
import { buildCliLookupEvidenceDiff, formatCliLookupEvidenceDiff } from '../cli/lookup-evidence-diff.mts';
import { buildLookupReplayCheckpointFacts } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { LOOKUP_EVIDENCE_RENEWAL_MAX_BYTES, LOOKUP_EVIDENCE_RENEWAL_MAX_FILES } from '../frontend/src/lib/lookup-evidence-renewal-selection.ts';
import { runLookupEvidenceReplayWorker } from '../frontend/src/lib/lookup-evidence-replay-worker.ts';
import {
  runLookupEvidenceReplayOperation,
  type LookupEvidenceReplayRequest, type LookupEvidenceReplayResponse,
} from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import {
  LOOKUP_EVIDENCE_REPLAY_MAX_BYTES,
  LOOKUP_EVIDENCE_REPLAY_MAX_ENTRIES,
  parseLookupEvidenceReplay,
} from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import {
  buildLookupEvidence,
  LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS,
  LOOKUP_EVIDENCE_PORTABLE_MAX_KEY_LENGTH,
  LOOKUP_EVIDENCE_PORTABLE_MAX_STRING_LENGTH,
  LOOKUP_EVIDENCE_SCHEMA,
  LOOKUP_EVIDENCE_SCHEMA_VERSION,
  PUBLISHED_V2_LOOKUP_EVIDENCE_SCHEMA_VERSION,
  projectLookupEvidenceRegistryInsights,
  projectLookupEvidenceRdapSourcePublication,
  projectLookupEvidenceWhoisSourcePublication,
} from '../frontend/src/lib/analysis/evidence-export.ts';
import { compareRegistrySources } from '../lib/registry-comparison.mts';
import { inspectSslblCertificate } from '../lib/sslbl-intelligence.mts';
import { SSLBL_CERTIFICATE_SNAPSHOT } from '../lib/sslbl-certificates.generated.mts';
import { buildLookupEvidenceReplayDiff } from '../lib/lookup-evidence-replay-diff.mts';
import { readCaseClaimEvidence } from '../lib/case-claim-evidence.mts';
import { buildLookupEvidenceReport } from '../lib/evidence-report.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { caseEvidenceTimeline, currentCaseEvidence, normalizeEvidenceHistory } from '../packages/cases/case-evidence-model.mts';
import { buildRegistryInsights } from '../lib/registry-insights.mts';
import { loadLookupEvidenceV26Fixture } from './lookup-evidence-v26-fixture.mts';
import { loadLookupEvidenceV27Fixture } from './lookup-evidence-v27-fixture.mts';
import { buildFixtureRegistrarStanding as buildRegistrarStanding } from './registrar-standing-fixture.mts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';

function evidence(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: LOOKUP_EVIDENCE_SCHEMA,
    schemaVersion: LOOKUP_EVIDENCE_SCHEMA_VERSION,
    generatedAt: '2026-07-31T00:00:00.000Z',
    application: {
      name: 'WHOISleuth',
      version: '1.34.1',
      projectUrl: 'https://github.com/slicedearth/whoisleuth',
    },
    query: { submitted: 'example.test', registrableDomain: 'example.test', type: 'domain' },
    diagnostics: {
      rdap: { status: 'success', fetchedAt: '2026-07-31T00:00:00.000Z', timeStatus: 'accepted' },
      whois: { status: 'partial', queriedAt: '2026-07-31T00:00:00.000Z', timeStatus: 'accepted' },
    },
    sources: {
      rdap: {
        status: 'success',
        endpoint: null,
        transportSecurity: null,
        httpStatus: null,
        fetchedAt: '2026-07-31T00:00:00.000Z',
        attempts: [],
        parsed: {
          domain: 'example.test',
          registrar: { name: 'Example Registrar', roles: [], publicIds: [] },
          nameservers: ['ns1.example.test'],
          lifecycle: { createdDateIso: '2025-01-01T00:00:00.000Z' },
          contactsExcluded: true,
        },
      },
      whois: {
        status: 'partial',
        queriedAt: '2026-07-31T00:00:00.000Z',
        authoritativeHop: null,
        failedHop: null,
        conflictingHop: null,
        parsed: { contactsExcluded: true },
        chain: [],
      },
      reverseDns: null,
      network: null,
      securityTxt: null,
      sslbl: null,
    },
    analysis: {
      registrarStanding: null,
      availability: {
        state: 'registered',
        confidence: 'high',
        registryContactsExcluded: true,
        dns: { status: 'success', records: {} },
        http: { status: 'success', finalUrl: 'https://example.test/' },
        tls: {
          status: 'success',
          complete: true,
          connectedAddress: '192.0.2.10',
          hostname: { matches: true, error: null },
          certificate: {
            fingerprintSha256: 'a'.repeat(64),
            validFrom: '2026-07-01T00:00:00.000Z',
            validTo: '2026-10-01T00:00:00.000Z',
            subjectAltNames: { dnsNames: ['example.test'] },
          },
        },
        pageIdentity: { status: 'success', title: '<script>alert(1)</script>' },
        technologyProfile: { status: 'success', findings: [{ name: 'Example CMS' }] },
      },
      registryComparison: {
        fields: [{ label: 'Statuses', status: 'conflict' }],
      },
      registryInsights: { version: 3 },
      registrarPublicationComparison: null,
    },
    ...overrides,
  };
}

test('the replay worker verifies the original bytes, compares a second file and rejects oversize files before reading', async (t) => {
  const original = `\uFEFF${JSON.stringify(evidence())}`;
  const request = {
    kind: 'read', file: new Blob([original]), expectedSha256: createHash('sha256').update(original).digest('hex'),
  } as const;
  const read = await runLookupEvidenceReplayOperation(request);
  assert.equal(read.kind, 'read');
  assert.equal(read.result.target, 'example.test');
  assert.equal(read.result.digestVerified, true);
  assert.equal((await runLookupEvidenceReplayOperation({ ...request, file: new Blob([original.slice(1)]) })).kind, 'error');

  const compared = await runLookupEvidenceReplayOperation({ kind: 'compare', file: request.file, left: read.result });
  assert.equal(compared.kind, 'compare');
  assert.equal(compared.result.counts.observedChanges, 0);
  assert.ok(compared.result.counts.unchanged > 0);

  const oversized = new Blob([' '.repeat(LOOKUP_EVIDENCE_REPLAY_MAX_BYTES + 1)]);
  const readOversized = t.mock.method(oversized, 'arrayBuffer');
  assert.equal((await runLookupEvidenceReplayOperation({ ...request, file: oversized })).kind, 'error');
  assert.equal(readOversized.mock.callCount(), 0);
});

test('renewal batches keep only expiry events and file identity and count other inputs separately', async () => {
  const observedAt = '2026-07-31T00:00:00.000Z', expiry = '2027-01-20T00:00:00.000Z';
  const document = buildLookupEvidence({
    query: 'expiry.example', registrableDomain: 'expiry.example', type: 'domain',
    availability: { state: 'registered', confidence: 'high', domain: 'expiry.example' },
    rdap: { fetchedAt: observedAt, parsed: { domain: 'expiry.example', events: [{ action: 'expiration', date: expiry }] } },
    diagnostics: { rdap: { status: 'success', fetchedAt: observedAt }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }, { generatedAt: observedAt });
  const original = `\uFEFF${JSON.stringify(document)}`;
  const response = await runLookupEvidenceReplayOperation({ kind: 'renewal', files: [
    new Blob([original]),
    new Blob([JSON.stringify(buildLookupEvidence({ query: 'AS64496', type: 'asn' }, { generatedAt: observedAt }))]),
    new Blob(['not JSON']),
  ] });
  assert.equal(response.kind, 'renewal');
  assert.deepEqual(response.result, {
    rows: [{
      domain: 'expiry.example', exportedAt: observedAt, observedAt, sourceState: 'success',
      digest: createHash('sha256').update(original).digest('hex'),
      events: [
        { action: 'expiration', label: 'Registry expiry event', state: 'reported', dates: [expiry] },
        { action: 'registrar expiration', label: 'Registrar registration expiration event', state: 'not_reported', dates: [] },
      ],
    }],
    withoutExpiry: 1, unreadable: 1,
  });
});

test('renewal batches reject over-count and over-budget selections before reading any file', async t => {
  const small = new Blob(['{}']);
  const maximum = new Blob([new Uint8Array(LOOKUP_EVIDENCE_REPLAY_MAX_BYTES)]);
  const readSmall = t.mock.method(small, 'arrayBuffer');
  const readMaximum = t.mock.method(maximum, 'arrayBuffer');
  const excess = 1 + Math.floor(LOOKUP_EVIDENCE_RENEWAL_MAX_BYTES / LOOKUP_EVIDENCE_REPLAY_MAX_BYTES);
  for (const files of [
    Array(LOOKUP_EVIDENCE_RENEWAL_MAX_FILES + 1).fill(small),
    Array(excess).fill(maximum),
    [small, new Blob()],
  ]) {
    assert.equal((await runLookupEvidenceReplayOperation({ kind: 'renewal', files })).kind, 'error');
  }
  assert.equal(readSmall.mock.callCount(), 0);
  assert.equal(readMaximum.mock.callCount(), 0);
});

test('the replay client and worker settle one request and discard a cancelled reply', async t => {
  type Listener = (event: MessageEvent<LookupEvidenceReplayRequest>) => Promise<void>;
  const replies: LookupEvidenceReplayResponse[] = [];
  const scope = { onmessage: null as Listener | null, postMessage: (reply: LookupEvidenceReplayResponse) => replies.push(reply) };
  const received: LookupEvidenceReplayRequest[] = [];
  const workers: ControlledWorker[] = [];
  class ControlledWorker {
    onmessage: ((event: MessageEvent<LookupEvidenceReplayResponse>) => void) | null = null;
    terminated = false;
    constructor() { workers.push(this); }
    postMessage(request: LookupEvidenceReplayRequest) { received.push(request); }
    terminate() { this.terminated = true; }
  }
  for (const [name, value] of [['self', scope], ['Worker', ControlledWorker]] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  await import('../frontend/src/lib/workers/lookup-evidence-replay.worker.ts');
  const request = { kind: 'read', file: new Blob([JSON.stringify(evidence())]), expectedSha256: '' } as const;
  const reply = runLookupEvidenceReplayWorker(request, new AbortController().signal);
  const handle = scope.onmessage;
  const selected = received[0];
  assert.ok(handle);
  assert.ok(selected);
  await handle(new MessageEvent('message', { data: selected }));
  assert.equal(scope.onmessage, null);
  assert.equal(replies.length, 1);
  const response = replies[0];
  assert.ok(response);
  workers[0]!.onmessage?.(new MessageEvent('message', { data: response }));
  assert.equal((await reply).target, 'example.test');
  assert.equal(workers[0]!.terminated, true);

  const controller = new AbortController();
  const cancelled = runLookupEvidenceReplayWorker(request, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(workers[1]!.onmessage, null);
  assert.equal(workers[1]!.terminated, true);
});

test('Case pins retain registry nameservers at the apex and omit an unscoped fallback', async () => {
  const at = '2026-07-31T00:00:00.000Z';
  for (const published of [true, false]) {
    const document = buildLookupEvidence({
      type: 'domain',
      query: 'login.example.test',
      inputHostname: 'login.example.test',
      registrableDomain: 'example.test',
      isSubdomain: true,
      rdap: { fetchedAt: at, parsed: { domain: 'example.test',
        ...(published ? { nameservers: ['ns.registry.example'] } : {}) } },
      diagnostics: { rdap: { status: 'success', fetchedAt: at }, whois: { status: 'skipped' } },
      availability: {
        applicable: true, state: 'registered', confidence: 'high',
        domain: 'example.test', observationHostname: 'login.example.test',
        nameservers: ['ns.delegation.example'],
        dns: { status: 'success', complete: true, observedAt: at, records: { ns: ['ns.service.example'] } },
      },
    }, { generatedAt: at });
    const replay = await parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true });
    const retained = replay.facts.find(fact => fact.id === 'registration.nameservers');
    const pin = buildLookupReplayCheckpointFacts(replay).find(fact => fact.field.endsWith('.nameservers'));
    if (published) {
      assert.equal(retained?.sourceId, 'rdap');
      assert.equal(pin?.field, 'registration.nameservers');
      assert.equal(pin?.category, 'registration');
      assert.equal(pin?.observationHostname, 'example.test');
      assert.equal(pin?.value, 'ns.registry.example');
    } else {
      assert.equal(retained, undefined, 'neither a repeated summary nor child DNS can supply the apex nameservers');
      assert.equal(pin, undefined);
    }
  }
});

function rebuildCurrentRegistryDerivations(document: Record<string, unknown>): void {
  const sources = document.sources as Record<string, Record<string, unknown>>;
  const diagnostics = document.diagnostics as Record<string, Record<string, unknown>>;
  const analysis = document.analysis as Record<string, unknown>;
  const rdap = sources.rdap!;
  const whois = sources.whois!;
  const rdapStatus = String(diagnostics.rdap?.status ?? 'error');
  const whoisStatus = String(diagnostics.whois?.status ?? 'error');
  const rdapParsed = ['success', 'partial'].includes(rdapStatus) ? rdap.parsed : null;
  const whoisParsed = ['complete', 'partial'].includes(whoisStatus) ? whois.parsed : null;
  analysis.registryComparison = compareRegistrySources(rdapParsed, whoisParsed, {
    rdapStatus,
    whoisStatus,
  });
  analysis.registryInsights = projectLookupEvidenceRegistryInsights(buildRegistryInsights({
    rdapParsed,
    rdapStatus,
    rdapFetchedAt: rdap.fetchedAt,
    whoisParsed,
    whoisStatus,
    whoisQueriedAt: whois.queriedAt,
  }));
}

test('replay validates and summarizes a current first-party export without raw rendering', async () => {
  const replay = await parseLookupEvidenceReplay(JSON.stringify(evidence()));
  assert.equal(replay.target, 'example.test');
  assert.equal(replay.caseDomain, 'example.test');
  assert.equal(replay.availability, 'registered');
  assert.equal(replay.digestSha256.length, 64);
  assert.equal(replay.digestVerified, false);
  assert.equal(replay.generatorVersion, '1.34.1');
  assert.ok(replay.sources.some((source) => source.id === 'rdap' && source.state === 'success'));
  assert.ok(replay.facts.some((fact) => fact.id === 'technology.detected'
    && fact.sourceId === 'technology'
    && fact.sourceState === 'success'
    && fact.label === 'Detected technology'
    && fact.value === 'Example CMS'));
  assert.ok(replay.facts.some((fact) => fact.id === 'registration.registrar'
    && fact.sourceId === 'rdap'
    && fact.sourceState === 'success'));
  assert.ok(!replay.contradictions.some((value) => value.includes('Statuses')), 'an unsupported supplied conflict is not evidence');
  assert.ok(replay.unknowns.some((value) => value.includes('WHOIS')));
  assert.ok(replay.recommendedSteps.some((value) => value.includes('historical evidence')));
  assert.ok(replay.graph.edges.some((edge) => edge.kind === 'presents-certificate'));
  assert.ok(replay.graph.edges.some((edge) => edge.kind === 'reviewed-hostname-match'));
  assert.ok(!replay.graph.edges.some((edge) => edge.kind === 'reviewed-runtime-trust'));
  assert.equal(JSON.stringify(replay).includes('<script>'), true);
});

test('activity needs eligible HTTP and page evidence on both sides even when the strings agree', async () => {
  const capture = async (activityStatus:string, http='success', page='success', complete=true) => {
    const document = evidence();
    Object.assign((document.analysis as { availability: object }).availability, {
      activityStatus, http:{status:http,complete}, pageIdentity:{status:page,complete:page==='success'},
    });
    return parseLookupEvidenceReplay(JSON.stringify(document));
  };
  const good = await capture('active');
  const activity = (a:typeof good,b:typeof good) =>
    buildLookupEvidenceReplayDiff(a,b).rows.find(row => row.id === 'fact:website.activity')?.kind;
  assert.equal(activity(good,good),'unchanged');
  assert.equal(activity(good,await capture('parked')),'observed_change');
  for (const bad of [await capture('unreachable','error','unavailable',false),await capture('active','error'),
    await capture('parked','success','partial'),await capture('active','success','success',false)]) {
    assert.equal(activity(good,bad),'collection_quality_difference');
    assert.equal(activity(bad,good),'collection_quality_difference');
  }
});

test('browser and CLI compare full bounded facts without revealing undisplayed text', async () => {
  const capture = (suffix:string, extra:boolean, truncated=false) => {
    const document = evidence();
    const findings = Array.from({length:12},(_,i)=>({name:`Technology ${i}`}));
    if (extra) findings.push({name:'Unshown technology'});
    Object.assign((document.analysis as {availability:object}).availability, {
      http:{status:'success',complete:true,finalUrl:`https://example.test/${'a'.repeat(301)}${suffix}`},
      pageIdentity:{status:'success',complete:true,title:'b'.repeat(301)+suffix},
      technologyProfile:{status:'success',complete:true,findings,truncated},
    });
    return JSON.stringify(document);
  };
  const before = capture('hidden-first',false), after = capture('hidden-second',true);
  const read = await runLookupEvidenceReplayOperation({
    kind: 'read', file: new Blob([before]), expectedSha256: createHash('sha256').update(before).digest('hex'),
  });
  assert.equal(read.kind,'read');
  const compared = await runLookupEvidenceReplayOperation({kind:'compare',left:structuredClone(read.result),file:new Blob([after])});
  assert.equal(compared.kind,'compare');
  const diff = await buildCliLookupEvidenceDiff(before,after);
  assert.deepEqual(compared.result.rows,diff.comparison.rows);
  const view = await buildCliLookupEvidenceView(after);
  const output = JSON.stringify([compared.result,view,diff,formatCliLookupEvidenceDiff(diff),formatCliLookupEvidenceView(view)]);
  assert.doesNotMatch(output,/hidden-first|hidden-second|Unshown technology|comparisonKeys/u);
  const identical = await buildCliLookupEvidenceDiff(after,after);
  const limited = buildLookupEvidenceReplayDiff(view.replay,view.replay);
  for (const id of ['fact:website.final-url','fact:page.title','fact:technology.detected']) {
    const row = diff.comparison.rows.find(item=>item.id === id);
    assert.ok(row);
    assert.equal(row.kind,'observed_change',id);
    assert.equal(row.left,row.right);
    assert.match(row.explanation,/beyond the displayed preview/u);
    assert.equal(identical.comparison.rows.find(item=>item.id === id)?.kind,'unchanged',id);
    assert.equal(limited.rows.find(item=>item.id === id)?.kind,'collection_quality_difference',id);
  }
  const clipped = await buildCliLookupEvidenceDiff(before,capture('hidden-first',true,true));
  assert.equal(clipped.comparison.rows.find(item=>item.id === 'fact:technology.detected')?.kind,'collection_quality_difference');
  const longUrl = 'https://example.test/' + 'x'.repeat(279);
  assert.equal(longUrl.length,300);
  const url = (value:string) => before.replace(/https:\/\/example\.test\/a+hidden-first/u,value);
  const boundary = await buildCliLookupEvidenceDiff(url(longUrl),url(longUrl.slice(0,-1)));
  assert.equal(boundary.comparison.rows.find(item=>item.id === 'fact:website.final-url')?.kind,'observed_change');
});

test('replay preserves the submitted hostname and uses explicit observation scope as its graph root', async () => {
  const document = evidence();
  document.query = {
    submitted: 'portal.example.test',
    inputHostname: 'portal.example.test',
    registrableDomain: 'example.test',
    type: 'domain',
  };
  (document.analysis as { availability: Record<string, unknown> }).availability.observationHostname = 'portal.example.test';
  const replay = await parseLookupEvidenceReplay(JSON.stringify(document));
  assert.equal(replay.target, 'portal.example.test');
  assert.equal(replay.caseDomain, 'example.test');
  assert.ok(replay.graph.nodes.some((node) => (
    node.kind === 'target' && node.label === 'portal.example.test'
  )));
  assert.equal(replay.graph.nodes.some((node) => (
    node.kind === 'target' && node.label === 'example.test'
  )), false);
});

test('replay retains only fields dated to its Case snapshot and keeps complete page negatives', async () => {
  const document = evidence();
  document.generatedAt = '2026-08-05T00:00:00.000Z';
  document.query = {
    submitted: 'portal.example.test',
    inputHostname: 'portal.example.test',
    registrableDomain: 'example.test',
    type: 'domain',
  };
  const availability = (document.analysis as Record<string, Record<string, unknown>>).availability!;
  availability.source = 'rdap';
  availability.activityStatus = 'active';
  availability.hasPasswordField = true;
  availability.hasExternalFormAction = false;
  availability.phishingLanguageMatch = 'Account access language observed';
  (availability.pageIdentity as Record<string, unknown>).observedAt = '2026-07-31T00:00:00.000Z';
  const http = availability.http as Record<string, unknown>;
  Object.assign(http, { source: 'http', observedAt: '2026-07-31T00:00:00.000Z',
    response: { bodyInspected: true, capturedBodyBytes: 72 } });
  const read = () => parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true });
  const replay = await read();
  const caseEvidence = replay.caseEvidence;

  assert.ok(caseEvidence);
  assert.equal(caseEvidence.source, 'import');
  assert.equal(caseEvidence.capturedAt, '2026-07-31T00:00:00.000Z');
  assert.equal(caseEvidence.inputHostname, 'portal.example.test');
  assert.equal(caseEvidence.scanDepth, 'unknown');
  assert.equal(caseEvidence.registrar, 'Example Registrar');
  assert.equal(caseEvidence.activityStatus, 'active');
  assert.equal(caseEvidence.httpFinalOrigin, 'https://example.test');
  assert.equal(caseEvidence.hasPasswordField, true);
  // Without retained quality or an explicitly complete page source, a false cue stays unknown.
  assert.equal(caseEvidence.hasExternalFormAction, null);
  assert.equal(caseEvidence.phishingLanguageMatch, 'Account access language observed');
  (availability.pageIdentity as Record<string, unknown>).complete = true;
  assert.equal((await read()).caseEvidence?.hasExternalFormAction, false);
  http.observedAt = '2026-08-01T00:00:00.000Z';
  (availability.pageIdentity as Record<string, unknown>).observedAt = http.observedAt;
  const mixed = await read();
  assert.equal(mixed.caseEvidence?.capturedAt, caseEvidence.capturedAt);
  assert.equal(mixed.caseEvidence?.activityStatus, null);
  assert.equal(mixed.caseEvidence?.hasPasswordField, null);
  assert.ok(buildLookupReplayCheckpointFacts(mixed).some(fact => fact.field === 'page.password_field'
    && fact.observedAt === '2026-08-01T00:00:00.000Z'));
});

test('a replay cannot move an availability decision onto another registration or an earlier clock', async () => {
  const host = 'portal.tenant.example.test', root = 'example.test', tenant = 'tenant.example.test';
  const start = '2026-08-01T00:00:00.000Z', end = '2026-08-01T00:01:10.000Z';
  function capture(domain: string, name: string, state = 'registered', fetchedAt = start, declared: string | null = domain) {
    return buildLookupEvidence({
      type: 'domain', query: host, registrableDomain: domain, inputHostname: host, isSubdomain: true,
      availability: { applicable: true, ...(declared ? { domain: declared } : {}), observationHostname: host, state, source: 'rdap',
        confidence: 'medium', http: { status: 'success', complete: true, observedAt: end, finalUrl: 'https://' + host } },
      rdap: { fetchedAt, parsed: { domain, ...(name ? { registrar: { name }, nameservers: [`ns.${name}.example`] } : {}) } },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    }, { generatedAt: end });
  }
  const read = (doc: unknown) => parseLookupEvidenceReplay(JSON.stringify(doc), { includeCasePageContext: true });
  for (const [domain, wrong] of [[root, tenant], [tenant, root], [root, 'other.test']] as const) {
    assert.throws(() => capture(domain, 'one', 'registered', start, wrong));
    const changed = JSON.parse(JSON.stringify(capture(domain, 'one')));
    changed.analysis.availability.domain = wrong;
    await assert.rejects(read(changed), /collection contract/u);
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(changed)), /observation hostname binding/u);
  }
  const first = await read(capture(root, 'one'));
  assert.equal(first.caseEvidence?.availability, 'registered');
  for (const other of [await read(capture(tenant, 'one')), await read(capture(tenant, 'two'))]) {
    for (const [left, right] of [[first, other], [other, first]] as const) {
      const rows = buildLookupEvidenceReplayDiff(left, right).rows;
      for (const field of ['domain', 'registrar', 'nameservers']) {
        assert.equal(rows.find(row => row.id === 'fact:registration.' + field)?.kind, 'collection_quality_difference');
      }
      assert.equal(rows.find(row => row.id === 'fact:website.final-url')?.kind, 'unchanged');
    }
  }
  const earlier = await read(capture(root, 'one', 'for_sale'));
  assert.equal(earlier.caseEvidence?.availability, null);
  assert.equal(earlier.caseEvidence?.registrar, 'one');
  assert.equal((await read(capture(root, '', 'for_sale'))).caseEvidence, undefined);
  const aligned = await read(capture(root, '', 'for_sale', end));
  assert.equal(aligned.availability, 'for sale');
  assert.equal(aligned.caseEvidence?.availability, 'for_sale');
  assert.equal(normalizeEvidenceHistory([aligned.caseEvidence], { caseDomain: root })[0]?.availability, 'for_sale');
  assert.equal((await read(capture(root, '', 'registered', start, null))).caseEvidence?.availability, 'registered');
});

test('an earlier export that names another registration stays readable without its decision', async () => {
  type Export = { schemaVersion: number; diagnostics: Record<'rdap' | 'whois', object>; analysis: { availability: Record<string, unknown> } };
  const name = 'example.test', at = '2026-08-01T00:00:00.000Z';
  const everything = { includeRegistrationExpiry: true, includeRecovery: true, includeDnsChangeObservation: true, includeMxObservation: true,
    includeAddressObservations: true, includeTlsLeafObservation: true, includeDeployment: true, includePageComparison: true,
    includeCasePageContext: true, includePublishedNameservers: true, includeRegistrationReadings: true } as const;
  const read = (doc: unknown) => parseLookupEvidenceReplay(JSON.stringify(doc), everything);
  const current: Export = JSON.parse(JSON.stringify(buildLookupEvidence({
    type: 'domain', query: name, registrableDomain: name, inputHostname: name, isSubdomain: false,
    availability: { applicable: true, domain: name, state: 'expiring', confidence: 'medium', source: 'rdap' },
    rdap: { fetchedAt: at, parsed: { domain: name, registrar: { name: 'Example Registrar' }, nameservers: ['ns1.example.test'] } },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
  }, { generatedAt: at })));
  // The preceding schema has the same interpretation, without the qualified registration clocks.
  const earlier = structuredClone(current);
  earlier.schemaVersion = 32;
  for (const id of ['rdap', 'whois'] as const) Reflect.deleteProperty(earlier.diagnostics[id], 'timeStatus');
  const vary = (source: Export, fields: Record<string, unknown>) => {
    const copy = structuredClone(source);
    Object.assign(copy.analysis.availability, fields);
    return copy;
  };
  const refused = async (doc: unknown) => {
    await assert.rejects(read(doc), /collection contract/u);
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(doc)), /observation hostname binding/u);
    assert.throws(() => buildLookupEvidenceReport(doc), /collection contract/u);
  };

  const matching = await read(earlier);
  assert.deepEqual([matching.availability, matching.confidence, matching.caseEvidence?.availability], ['expiring', 'medium', 'expiring']);
  const absent = structuredClone(earlier);
  Reflect.deleteProperty(absent.analysis.availability, 'domain');
  assert.equal((await read(absent)).availability, 'expiring');

  for (const domain of ['other.test', 'portal.example.test']) {
    const unrelated = vary(earlier, { domain });
    assert.equal((await verifyOfflineArtifact(JSON.stringify(unrelated))).state, 'structure_valid');
    const replay = await read(unrelated);
    assert.deepEqual([replay.availability, replay.confidence, replay.observationHostname], ['unknown', 'not reported', null]);
    assert.ok(replay.limitations.some(note => /names another registration/u.test(note)));
    // The registration's own publication still supports the Case, without the decision.
    assert.deepEqual([replay.caseEvidence?.availability, replay.caseEvidence?.confidence, replay.caseEvidence?.registrar], [null, null, 'Example Registrar']);
    const bytes = new TextEncoder().encode(JSON.stringify(unrelated));
    const outputs: unknown[] = [replay, buildLookupEvidenceReport(unrelated), buildLookupReplayCheckpointFacts(replay), normalizeEvidenceHistory([replay.caseEvidence], { caseDomain: name }),
      formatCliLookupEvidenceView(await buildCliLookupEvidenceView(JSON.stringify(unrelated), at)),
      await readCaseClaimEvidence(bytes, { digestSha256: await sha256ArtifactBytes(bytes), byteLength: bytes.byteLength })];
    for (const [left, right] of [[replay, matching], [matching, replay]] as const) {
      const diff = buildLookupEvidenceReplayDiff(left, right);
      assert.equal(diff.counts.observedChanges, 0);
      // The registration is not offered as the host that the earlier export examined.
      const host = diff.rows.find(row => row.id === 'collection:hostname');
      assert.deepEqual([host?.kind, host?.left, host?.right],
        ['collection_quality_difference', ...[left, right].map(side => side === replay ? 'not recorded' : name)]);
      outputs.push(diff);
    }
    assert.equal(buildLookupEvidenceReplayDiff(replay, replay).rows.some(row => row.id === 'collection:hostname'), false);
    for (const output of outputs) for (const value of [domain, 'expiring']) assert.equal(JSON.stringify(output).includes(value), false, value);

    // A current export is refused, as is an earlier one that also holds a host observation.
    await refused(vary(current, { domain }));
    const observed: Record<string, unknown>[] = [{ hasMx: true }, { pageTitle: 'Example' }, { nameservers: ['ns1.other.test'] },
      { observationHostname: name }, { dns: { version: 1, status: 'success' } }];
    for (const fields of observed) await refused(vary(earlier, { domain, ...fields }));
  }
  await refused(vary(earlier, { domain: 'not a hostname' }));
});

test('the frozen earlier export replays its own registration evidence without the decision it retained', async () => {
  const raw = readFileSync(new URL('./fixtures/lookup-evidence-v30-negative-whois.json', import.meta.url), 'utf8');
  const document = JSON.parse(raw);
  assert.notEqual(document.analysis.availability.domain, document.query.registrableDomain);
  const replay = await parseLookupEvidenceReplay(raw, { includeCasePageContext: true });
  assert.deepEqual([replay.schemaVersion, replay.caseDomain, replay.availability, replay.observationHostname],
    [30, document.query.registrableDomain, 'unknown', null]);
  assert.equal(replay.caseEvidence, undefined);
  assert.equal(replay.sources.find(source => source.id === 'whois')?.state, 'complete');
  assert.equal(JSON.stringify(replay).includes(document.analysis.availability.domain), false);
  const reported = (value: Record<string, unknown>) => buildLookupEvidenceReport(value).assessment.find(field => field.label === 'Availability')?.value;
  assert.equal(reported(document), 'Unknown');
  const matching = structuredClone(document);
  matching.analysis.availability.domain = document.query.registrableDomain;
  assert.equal(reported(matching), 'Available');

  // A source that states any other outcome examined the host that the decision names.
  const sources: [string, Record<string, unknown>, boolean][] = [
    ['network', { state: 'unsupported', status: 'success' }, false], ['network', { state: 'success', status: 'unsupported' }, false],
    ['network', { status: 'not_found' }, false], ['reverseDns', { status: 'skipped' }, true],
    ['securityTxt', { state: 'unsupported', status: 'unsupported' }, true], ['securityTxt', { state: 'unavailable', status: 'error' }, false],
    ['sslbl', { fingerprintSha1: 'a'.repeat(40) }, false],
  ];
  for (const [id, fields, admitted] of sources) {
    const changed = structuredClone(document);
    changed.sources[id] = { ...changed.sources[id], ...fields };
    const read = parseLookupEvidenceReplay(JSON.stringify(changed));
    const label = `${id} ${JSON.stringify(fields)}`;
    if (admitted) assert.deepEqual([(await read).availability, reported(changed)], ['unknown', 'Unknown'], label);
    else {
      await assert.rejects(read, /collection contract/u, label);
      assert.throws(() => reported(changed), /collection contract/u, label);
    }
  }
});

test('a later export does not reorder Case observations or create a repeated observation', async () => {
  async function retained(observedAt: string | null, exportedAt: string, nameserver: string) {
    const document = buildLookupEvidence({
      type: 'domain', query: 'example.test', registrableDomain: 'example.test',
      rdap: { fetchedAt: observedAt, parsed: { domain: 'example.test', nameservers: [nameserver] } },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    }, { generatedAt: exportedAt });
    return (await parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true })).caseEvidence;
  }
  const oldAt = '2026-08-01T00:00:00.000Z', newAt = '2026-08-02T00:00:00.000Z';
  const saved = '2026-08-03T00:00:00.000Z', resaved = '2026-08-04T00:00:00.000Z';
  const recent = await retained(newAt, saved, 'ns.new.example');
  const earlier = await retained(oldAt, resaved, 'ns.old.example');
  const sameObservation = await retained(newAt, resaved, 'ns.new.example');
  const history = normalizeEvidenceHistory([recent, earlier, sameObservation], { caseDomain: 'example.test' });
  assert.deepEqual(history.map(snapshot => snapshot.capturedAt), [oldAt, newAt]);
  assert.deepEqual(currentCaseEvidence({ evidenceHistory: history }).snapshot?.nameservers, ['ns.new.example']);
  assert.deepEqual(caseEvidenceTimeline(history).map(entry => entry.hasRepeatedObservation), [false, false]);
  assert.equal(await retained(null, resaved, 'ns.old.example'), undefined);
  assert.equal(await retained(resaved, saved, 'ns.old.example'), undefined);
});

test('a publication for another domain stays visible without creating target relationships or Case evidence', async () => {
  const at = '2026-08-01T00:00:00.000Z';
  async function capture(domain: string, registrar: string) {
    const document = buildLookupEvidence({
      type: 'domain', query: 'example.test', registrableDomain: 'example.test',
      rdap: { fetchedAt: at, parsed: { domain, registrar: { name: registrar } } },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    }, { generatedAt: at });
    return parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true });
  }
  const current = await capture('example.test', 'Example Registrar');
  const foreign = await capture('other.test', 'Other Registrar');
  assert.ok(current.graph.edges.some(edge => edge.kind === 'registered-via'));
  assert.equal(foreign.graph.edges.some(edge => edge.kind === 'registered-via'), false);
  assert.equal(foreign.facts.find(fact => fact.id === 'registration.registrar')?.value, 'Other Registrar');
  assert.equal(buildLookupEvidenceReplayDiff(current, foreign).rows
    .find(row => row.id === 'fact:registration.registrar')?.kind, 'collection_quality_difference');
  assert.equal(foreign.caseEvidence, undefined);
  assert.equal(buildLookupReplayCheckpointFacts(foreign).some(fact => fact.category === 'registration'), false);
});

test('WHOIS for the Lookup domain supplies registration facts when RDAP names another domain', async () => {
  const rdapAt = '2026-08-01T00:00:00.000Z', whoisAt = '2026-08-01T00:05:00.000Z', exportedAt = '2026-08-01T01:00:00.000Z';
  const publication = (name: string) => ({ registrar: `${name} registrar`, nameservers: [`ns.${name}.example`],
    createdDate: name === 'other' ? '2001-01-01T00:00:00.000Z' : '2020-01-01T00:00:00.000Z',
    expiryDate: name === 'other' ? '2031-01-01T00:00:00.000Z' : '2030-01-01T00:00:00.000Z' });
  async function capture(rdapName: string | undefined, whois: object, status = 'complete', fetchedAt = rdapAt) {
    const other = publication('other');
    const document = buildLookupEvidence({
      type: 'domain', query: 'example.test', registrableDomain: 'example.test',
      rdap: { fetchedAt, parsed: { ...(rdapName ? { domain: rdapName } : {}), registrar: { name: other.registrar }, nameservers: other.nameservers,
        events: [{ action: 'registration', date: other.createdDate }, { action: 'expiration', date: other.expiryDate }] } },
      whois: { parsed: whois, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status, queriedAt: whoisAt } },
      availability: { applicable: true, domain: 'example.test', state: 'registered', confidence: 'high', source: 'rdap' },
    }, { generatedAt: exportedAt });
    return parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true });
  }
  const own = { domainName: 'EXAMPLE.TEST.', ...publication('own') };
  const registration = (replay: Awaited<ReturnType<typeof capture>>) => replay.facts.filter(fact => fact.id.startsWith('registration.'));
  for (const rdapName of ['other.test', undefined]) {
    const replay = await capture(rdapName, own);
    assert.deepEqual(registration(replay).map(fact => fact.id),
      ['domain', 'registrar', 'created', 'expires', 'nameservers'].map(field => `registration.${field}`));
    for (const fact of registration(replay)) {
      assert.deepEqual([fact.source, fact.sourceState, fact.sourceComplete], ['WHOIS', 'complete', replay.sources.find(source => source.id === 'whois')?.complete], fact.id);
    }
    assert.deepEqual(replay.publishedNameservers, ['ns.own.example']);
    assert.deepEqual([replay.caseEvidence?.capturedAt, replay.caseEvidence?.registrar, replay.caseEvidence?.createdDate, replay.caseEvidence?.expiryDate, replay.caseEvidence?.nameservers],
      [whoisAt, 'own registrar', own.createdDate, own.expiryDate, ['ns.own.example']]);
    // The availability decision came from the publication that was passed over.
    assert.equal(replay.caseEvidence?.availability, null);
    const pins = buildLookupReplayCheckpointFacts(replay).filter(fact => fact.category === 'registration');
    assert.ok(pins.length > 1 && pins.every(fact => fact.source === 'WHOIS' && fact.observedAt === whoisAt && fact.observationHostname === 'example.test'));
    const passedOver = replay.sources.find(source => source.id === 'rdap');
    assert.deepEqual([passedOver?.state, passedOver?.observedAt, passedOver?.complete], ['success', rdapAt, false]);
    assert.match(passedOver?.limitations.join(' ') ?? '', /does not identify/u);
  }
  // A readable different name is source context only. Anything else is described without repeating it.
  const passedOverNote = async (name: string, fetchedAt?: string) => {
    const replay = await capture(name, own, 'complete', fetchedAt);
    const pins = buildLookupReplayCheckpointFacts(replay).filter(fact => fact.category === 'registration');
    assert.ok(pins.length > 1 && pins.every(fact => fact.limitations.some(note => /Registry RDAP publication does not identify/u.test(note))));
    assert.equal(JSON.stringify([replay.target, replay.facts, replay.caseEvidence, pins]).includes(name), false, name);
    return replay.sources.find(source => source.id === 'rdap')!.limitations.join(' ');
  };
  assert.match(await passedOverNote('OTHER.test.'), /does not identify the Lookup registration domain\. It names other\.test\./u);
  assert.doesNotMatch(await passedOverNote('unreadable name/<b>'), /It names|unreadable/u);
  assert.match(await passedOverNote('other.test', '2026-08-02T00:00:00.000Z'), /(?:later than|after) the export[\s\S]*It names other\.test\./u);
  // Partial WHOIS stays partial. A field only the other publication holds stays visible under its own source, never as evidence.
  const partial = await capture('other.test', { domainName: 'example.test', registrar: 'own registrar' }, 'partial');
  assert.deepEqual(registration(partial).filter(fact => /registrar|nameservers/u.test(fact.id)).map(fact => [fact.value, fact.source, fact.sourceState]),
    [['own registrar', 'WHOIS', 'partial'], ['ns.other.example', 'Registry RDAP', 'success']]);
  // Without a matching publication, neither source can answer. A matching RDAP publication keeps its precedence.
  const unmatched = await capture('other.test', { ...own, domainName: 'third.test' });
  assert.equal(registration(unmatched).find(fact => fact.id === 'registration.registrar')?.source, 'Registry RDAP');
  for (const [replay, expected] of [[partial, [['registration.registrar', 'WHOIS', 'partial']]], [unmatched, []]] as const) {
    assert.equal(replay.caseEvidence, undefined);
    assert.equal(replay.publishedNameservers, undefined);
    assert.deepEqual(buildLookupReplayCheckpointFacts(replay).filter(fact => fact.category === 'registration')
      .map(fact => [fact.field, fact.source, fact.completeness]), expected);
  }
  assert.deepEqual(registration(await capture('example.test', own)).map(fact => [fact.id, fact.source]),
    ['domain', 'registrar', 'created', 'expires', 'nameservers'].map(id => ['registration.' + id, 'Registry RDAP']));
});

test('a replayed registrar link is complete only when nothing limits the registrar', async () => {
  // Version 26 exports can state that RDAP was complete. Later ones leave it unknown.
  const link = async (answer: object, publication: object = {}, diagnostic: object = {}) => {
    const document = JSON.parse(await loadLookupEvidenceV26Fixture());
    Object.assign(document.sources.rdap, answer);
    Object.assign(document.sources.rdap.parsed, { registrar: { name: 'Example Registrar' }, ...publication });
    Object.assign(document.diagnostics.rdap, diagnostic);
    const { graph } = await parseLookupEvidenceReplay(JSON.stringify(document));
    return graph.edges.find(edge => edge.kind === 'registered-via')?.completeness;
  };
  const complete = { complete: true };
  assert.equal(await link(complete), 'complete');
  assert.equal(await link(complete, { entitiesTruncated: true, truncatedEntityRoles: ['technical'], nameserversTruncated: true }), 'complete');
  for (const [publication, diagnostic] of [[{ serverTruncated: true }, {}], [{ truncatedEntityRoles: ['registrar'] }, {}], [{}, { complete: false }], [{}, { truncated: true }]]) {
    assert.equal(await link(complete, publication, diagnostic), 'partial', JSON.stringify([publication, diagnostic]));
  }
  assert.equal(await link({}), 'unknown');
});

test('an omission that affects the registrar keeps it as incomplete context without limiting other facts', async () => {
  async function capture(at: string, registrar: string, gap: object = {}, id: 'rdap' | 'whois' = 'rdap') {
    const shared = { nameservers: ['ns.own.example'], ...gap, ...(id === 'rdap'
      ? { events: [{ action: 'registration', date: '2020-01-01T00:00:00.000Z' }] } : { createdDate: '2020-01-01T00:00:00.000Z' }) };
    const document = buildLookupEvidence({
      type: 'domain', query: 'example.test', registrableDomain: 'example.test',
      ...(id === 'rdap' ? { rdap: { fetchedAt: at, parsed: { domain: 'example.test', registrar: { name: registrar }, ...shared } } }
        : { whois: { parsed: { domainName: 'example.test', registrar, ...shared }, chain: [] } }),
      diagnostics: { rdap: { status: id === 'rdap' ? 'success' : 'error' }, whois: id === 'whois' ? { status: 'complete', queriedAt: at } : { status: 'skipped' } },
    }, { generatedAt: at });
    return parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true });
  }
  const FIRST = '2026-08-01T00:00:00.000Z', NEXT = '2026-08-02T00:00:00.000Z';
  const kind = (before: Awaited<ReturnType<typeof capture>>, after: Awaited<ReturnType<typeof capture>>) =>
    buildLookupEvidenceReplayDiff(before, after).rows.find(row => row.id === 'fact:registration.registrar')?.kind;
  const registrarPin = (replay: Awaited<ReturnType<typeof capture>>) => buildLookupReplayCheckpointFacts(replay).find(fact => fact.field === 'registration.registrar');
  for (const [id, gap] of [['rdap', { serverTruncated: true }], ['rdap', { entitiesTruncated: true, truncatedEntityRoles: ['registrar'] }],
    ['whois', { fieldsTruncated: ['registrar'] }]] as const) {
    const label = `${id} ${JSON.stringify(gap)}`;
    const first = await capture(FIRST, 'First Registrar', {}, id), limited = await capture(NEXT, 'Next Registrar', gap, id);
    const fact = limited.facts.find(item => item.id === 'registration.registrar');
    assert.deepEqual([fact?.value, fact?.sourceComplete], ['Next Registrar', false], label);
    assert.deepEqual([registrarPin(limited)?.value, registrarPin(limited)?.completeness], ['Next Registrar', 'partial'], label);
    assert.equal(limited.caseEvidence?.registrar ?? null, null, label);
    for (const pair of [[first, limited], [limited, first]] as const) assert.equal(kind(...pair), 'collection_quality_difference', label);
    if (!('serverTruncated' in gap)) {
      assert.deepEqual([limited.caseEvidence?.createdDate, limited.caseEvidence?.nameservers], ['2020-01-01T00:00:00.000Z', ['ns.own.example']], label);
    }
    const complete = await capture(NEXT, 'Next Registrar', {}, id);
    assert.deepEqual([kind(first, complete), registrarPin(complete)?.completeness, complete.caseEvidence?.registrar], ['observed_change', 'complete', 'Next Registrar'], label);
  }
  for (const gap of [{ entitiesTruncated: true, truncatedEntityRoles: ['technical'] }, { eventsTruncated: true }]) {
    const unrelated = await capture(NEXT, 'Next Registrar', gap);
    assert.deepEqual([kind(await capture(FIRST, 'First Registrar'), unrelated), registrarPin(unrelated)?.completeness, unrelated.caseEvidence?.registrar],
      ['observed_change', 'complete', 'Next Registrar'], JSON.stringify(gap));
  }
});

test('replay retains incomplete, fallback and oversized nameserver sets only where their qualification is explicit', async () => {
  const observedAt = '2026-08-01T00:00:00.000Z';
  const nameservers = Array.from({ length: 13 }, (_, i) => `ns${i}.example`);
  for (const [state, names, snapshotCount] of [
    ['success', ['ns.example'], 1],
    ['success', nameservers, 0],
    ['partial', ['ns.example'], 0],
    ['error', undefined, 0],
  ] as const) {
    const document = buildLookupEvidence({
      type: 'domain', query: 'example.test', registrableDomain: 'example.test',
      rdap: { fetchedAt: observedAt, parsed: { domain: 'example.test', registrar: { name: 'Example Registrar' }, ...(names ? { nameservers: names } : {}) } },
      diagnostics: { rdap: { status: state, fetchedAt: observedAt }, whois: { status: 'skipped' } },
      availability: {
        domain: 'example.test', nameservers: ['ns.fallback.example'],
        dns: { status: 'success', complete: true, observedAt, records: { ns: ['ns.fallback.example'] } },
      },
    }, { generatedAt: observedAt });
    const replay = await parseLookupEvidenceReplay(JSON.stringify(document), { includeCasePageContext: true });
    assert.ok(replay.facts.find(fact => fact.id === 'registration.nameservers')?.value);
    assert.equal((replay.caseEvidence?.nameservers as unknown[] | undefined)?.length ?? 0, snapshotCount);
    const pin = buildLookupReplayCheckpointFacts(replay).find(fact => fact.field === 'registration.nameservers');
    if (state === 'success') assert.ok(names?.every(name => pin?.value?.includes(name)));
    else assert.equal(pin, undefined);
  }
});

test('replay requires explicit timestamps in supported documents', async () => {
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({ generatedAt: '2026-07-31T12:00:00.000' }))),
    /timestamp is missing or invalid/u,
  );
  const currentSource = evidence();
  (currentSource.sources as Record<string, Record<string, unknown>>).rdap!.fetchedAt = '2026-07-31T12:00:00.000';
  await assert.rejects(() => parseLookupEvidenceReplay(JSON.stringify(currentSource)), /explicit timezone/u);
  const offset = await parseLookupEvidenceReplay(JSON.stringify(evidence({ generatedAt: '2026-07-31T12:00:00.000+01:00' })));
  assert.equal(offset.exportedAt, '2026-07-31T11:00:00.000Z');
});

test('replay rejects reader-only Lookup evidence without mutating it', async () => {
  const unsupported = { schema: LOOKUP_EVIDENCE_SCHEMA, schemaVersion: 25 };
  const before = structuredClone(unsupported);
  await assert.rejects(parseLookupEvidenceReplay(JSON.stringify(unsupported)), /Only Lookup evidence schemas .* can be replayed/iu);
  assert.deepEqual(unsupported, before);
});

test('replay preserves the exact published schema-27 privacy boundary after schema 28 becomes current', async () => {
  const fixture = await loadLookupEvidenceV27Fixture();
  const replay = await parseLookupEvidenceReplay(fixture);
  assert.equal(replay.schemaVersion, PUBLISHED_V2_LOOKUP_EVIDENCE_SCHEMA_VERSION);
  assert.equal(replay.target, 'example.test');
  assert.equal(replay.facts.some((fact) => fact.id === 'registration.registrar-accreditation'), false);
  assert.equal(replay.facts.some((fact) => fact.id === 'registration.registrar-compliance'), false);

  const injected = JSON.parse(fixture) as Record<string, Record<string, unknown>>;
  injected.analysis!.registrarStanding = null;
  await assert.rejects(
    parseLookupEvidenceReplay(JSON.stringify(injected)),
    /cannot contain registrar standing/iu,
  );
});

test('replay retains separately attributed registrar accreditation and compliance facts', async () => {
  const document = evidence();
  document.generatedAt = '2026-09-03T12:00:00.000Z';
  const sources = document.sources as Record<string, Record<string, unknown>>;
  (sources.rdap!.parsed as Record<string, unknown>).registrarIanaId = '900003';
  (sources.whois!.parsed as Record<string, unknown>).registrarIanaId = '0900003';
  (document.analysis as Record<string, unknown>).registrarStanding = buildRegistrarStanding({
    registrarIanaId: '900003',
    now: new Date('2026-09-03T12:00:00.000Z'),
  });
  const replay = await parseLookupEvidenceReplay(JSON.stringify(document));
  assert.equal(replay.facts.find((fact) => fact.id === 'registration.registrar-accreditation')?.value, 'accredited');
  assert.equal(replay.facts.find((fact) => fact.id === 'registration.registrar-compliance')?.value, 'Official termination notice found');
  assert.ok(replay.sources.some((source) => source.id === 'registrar-accreditation'));
  assert.ok(replay.sources.some((source) => source.id === 'registrar-compliance'));

  (document.analysis as Record<string, unknown>).registrarStanding = buildRegistrarStanding({
    registrarIanaId: '2',
    now: new Date('2026-09-03T12:00:00.000Z'),
  });
  await assert.rejects(
    parseLookupEvidenceReplay(JSON.stringify(document)),
    /does not match its retained registration sources/iu,
  );

  (document.analysis as Record<string, unknown>).registrarStanding = buildRegistrarStanding({
    registrarIanaId: '900003',
    now: new Date('2026-09-03T12:00:00.000Z'),
  });
  document.generatedAt = '2026-09-03T08:00:00.000Z';
  await assert.rejects(
    parseLookupEvidenceReplay(JSON.stringify(document)),
    /observed after the export time/iu,
  );
});

test('replay keeps the frozen strict schema-26 compatibility fixture readable without inventing current metadata', async () => {
  const replay = await parseLookupEvidenceReplay(await loadLookupEvidenceV26Fixture());
  assert.equal(replay.schemaVersion, 26);
  assert.equal(replay.target, 'example.test');
  assert.equal(replay.pagePublicationMetadata, null);
  assert.equal(replay.httpDeliveryMetadata, null);
});

test('an extraneous schema-26 WHOIS domain key neither replaces the qualified name nor reads as a change', async () => {
  const capture = async (rdapName: string | undefined, whois: object) => {
    const document = JSON.parse(await loadLookupEvidenceV26Fixture());
    if (rdapName) document.sources.rdap.parsed.domain = rdapName; else document.sources.rdap.parsed = { handle: 'FIXTURE-1' };
    document.sources.whois.parsed = whois;
    return parseLookupEvidenceReplay(JSON.stringify(document));
  };
  const domain = (replay: Awaited<ReturnType<typeof capture>>) => {
    const fact = replay.facts.find(item => item.id === 'registration.domain');
    return [fact?.value, fact?.source, fact?.sourceComplete];
  };
  const left = await capture('other.test', { domainName: 'example.test', domain: 'wrong.test' });
  const right = await capture('other.test', { domainName: 'example.test', domain: 'changed.test' });
  for (const replay of [left, right]) assert.deepEqual(domain(replay).slice(0, 2), ['example.test', 'WHOIS']);
  assert.equal(buildLookupEvidenceReplayDiff(left, right).rows.find(row => row.id === 'fact:registration.domain')?.kind, 'unchanged');
  // The earlier key alone stays visible, but never qualifies the publication.
  assert.deepEqual(domain(await capture(undefined, { domain: 'example.test' })), ['example.test', 'WHOIS', false]);
});

test('replay sanitises terminal controls from exact public evidence without rewriting the input', async () => {
  const document = JSON.parse(await loadLookupEvidenceV26Fixture()) as Record<string, unknown>;
  const analysis = document.analysis as Record<string, Record<string, unknown>>;
  analysis.availability!.pageTitle = 'Account\u009b\u202e centre\u00ad';
  const input = JSON.stringify(document);
  const replay = await parseLookupEvidenceReplay(input);
  assert.equal(replay.facts.find((fact) => fact.id === 'page.title')?.value, 'Account centre');
  assert.doesNotMatch(JSON.stringify(replay), /[\u0080-\u009f]|\p{Default_Ignorable_Code_Point}/u);
  assert.match(input, /[\u0080-\u009f]|\p{Default_Ignorable_Code_Point}/u);
});

test('historical certificate matches and earlier listings survive both evidence readers', async () => {
  const fingerprintSha1 = SSLBL_CERTIFICATE_SNAPSHOT.fingerprintChunks[0]!.slice(0, 40);
  for (const [generatedAt, historical] of [
    ['2026-12-02T12:00:00.000Z', false], ['2028-12-02T12:00:00.000Z', true],
  ] as const) {
    const sslbl = inspectSslblCertificate({ certificate: { fingerprintSha1 } }, { now: generatedAt });
    const document = buildLookupEvidence({
      query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test', sslbl,
    }, { generatedAt });
    const entry = document.sources.sslbl!;
    assert.equal(entry.status, historical ? 'stale' : 'success');
    assert.equal(entry.verdict, 'listed');
    assert.equal(entry.complete, !historical);
    assert.equal(entry.fingerprintSha1, fingerprintSha1);
    assert.equal(entry.snapshot!.sourceUpdatedAt, SSLBL_CERTIFICATE_SNAPSHOT.sourceUpdatedAt);
    assert.equal(entry.snapshot!.digestSha256, SSLBL_CERTIFICATE_SNAPSHOT.entriesDigestSha256);
    assert.equal(entry.snapshot!.ageSeconds, historical ? null : sslbl.snapshot.ageSeconds);
    assert.equal(entry.referenceUrl === null, historical);
    const serialised = JSON.stringify(document);
    assert.equal((await parseLookupEvidenceReplay(serialised)).target, 'example.test');
    assert.equal((await verifyOfflineArtifact(serialised)).state, 'structure_valid');
  }
});

test('replay rejects current documents that carry excluded or arbitrary publication fields', async () => {
  const base = buildLookupEvidence({
    query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test',
    rdap: { parsed: { domain: 'example.test', registrar: { name: 'Example Registrar' } } },
    whois: { parsed: { domainName: 'example.test', registrar: 'Example Registrar' }, chain: [] },
    diagnostics: {
      rdap: { status: 'success', fetchedAt: '2026-08-15T00:00:00.000Z' },
      whois: { status: 'complete', queriedAt: '2026-08-15T00:00:00.000Z' },
    },
    availability: { applicable: true, state: 'registered', confidence: 'medium' },
  }, { generatedAt: '2026-08-15T00:00:00.000Z' });
  const original = JSON.stringify(base);
  assert.equal((await parseLookupEvidenceReplay(original)).target, 'example.test');
  assert.equal((await verifyOfflineArtifact(original)).state, 'structure_valid');
  const mutations: Array<[string, (document: Record<string, unknown>) => void]> = [
    ['RDAP source', (document) => { (document.sources as Record<string, Record<string, unknown>>).rdap!.raw = { entities: [] }; }],
    ['RDAP portable publication', (document) => {
      const rdap = (document.sources as Record<string, Record<string, Record<string, unknown>>>).rdap!;
      rdap.parsed!.registrant = { email: 'private@example.test' };
    }],
    ['RDAP portable publication', (document) => {
      const rdap = (document.sources as Record<string, Record<string, Record<string, unknown>>>).rdap!;
      delete rdap.parsed!.contactsExcluded;
    }],
    ['RDAP portable publication', (document) => {
      const rdap = (document.sources as Record<string, Record<string, Record<string, unknown>>>).rdap!;
      rdap.parsed!.contactsExcluded = false;
    }],
    ['RDAP source', (document) => { (document.sources as Record<string, Record<string, unknown>>).rdap!.unexpected = true; }],
    ['RDAP endpoint', (document) => {
      const rdap = (document.sources as Record<string, Record<string, unknown>>).rdap!;
      rdap.endpoint = 'https://user:secret@rdap.example.test/path?query=private#fragment';
    }],
    ['RDAP attempt 1', (document) => {
      const rdap = (document.sources as Record<string, Record<string, unknown>>).rdap!;
      rdap.attempts = [{
        endpoint: 'https://rdap.example.test/',
        transportSecurity: 'https',
        status: 200,
        outcome: 'success',
        detail: null,
        selected: true,
        authorization: 'not-retained',
      }];
    }],
    ['RDAP attempt 1 transport', (document) => {
      const rdap = (document.sources as Record<string, Record<string, unknown>>).rdap!;
      rdap.attempts = [{
        endpoint: 'https://rdap.example.test/',
        transportSecurity: 'http',
        status: '200',
        outcome: 'success',
        detail: null,
        selected: 'yes',
      }];
    }],
    ['WHOIS chain item 1', (document) => {
      const whois = (document.sources as Record<string, Record<string, unknown>>).whois!;
      whois.chain = [{
        server: 'whois.example.test',
        address: '192.0.2.10',
        queriedAt: '2026-07-31T00:00:00.000Z',
        queryProfile: 'plain-domain',
        responseEncoding: 'utf-8',
        status: 'success',
        detail: null,
        response: 'Registrant: Private Person',
        unexpected: true,
      }];
    }],
    ['WHOIS chain item 1 queriedAt', (document) => {
      const whois = (document.sources as Record<string, Record<string, unknown>>).whois!;
      whois.chain = [{
        server: 'whois.example.test',
        address: '192.0.2.10',
        queriedAt: 'not-a-timestamp',
        queryProfile: 'unreviewed-profile',
        responseEncoding: 'latin-1',
        status: 'invented',
        detail: null,
      }];
    }],
    ['availability analysis', (document) => {
      const availability = (document.analysis as Record<string, Record<string, unknown>>).availability!;
      availability.registrant = { name: 'Private registrant' };
    }],
    ['availability analysis', (document) => {
      const availability = (document.analysis as Record<string, Record<string, unknown>>).availability!;
      availability.structuredDataIdentity = {
        status: 'success',
        entities: [{
          types: ['Organization'],
          name: 'Example publisher',
          email: 'nested-private@example.test',
          owner: 'Private owner',
          value: 'https://example.test/path?session=private#fragment',
        }],
      };
    }],
    ['availability analysis', (document) => {
      const availability = (document.analysis as Record<string, Record<string, unknown>>).availability!;
      delete availability.registryContactsExcluded;
    }],
    ['registry insight derivation', (document) => {
      const insights = (document.analysis as Record<string, Record<string, unknown>>).registryInsights!;
      insights.abuseRouting = { email: 'abuse@example.test' };
    }],
  ];
  for (const [area, mutate] of mutations) {
    const document = structuredClone(base) as Record<string, unknown>;
    mutate(document);
    const serialized = JSON.stringify(document);
    await assert.rejects(
      () => parseLookupEvidenceReplay(serialized),
      /privacy-minimised publication boundary/iu,
    );
    await assert.rejects(
      () => verifyOfflineArtifact(serialized),
      { message: `Lookup evidence ${area} has an unsupported or malformed structure.` },
      area,
    );
  }
  assert.equal(JSON.stringify(base), original);
});

test('current replay retains reviewed credential-category counts at their exact model path', async () => {
  const document = evidence();
  const availability = (document.analysis as Record<string, Record<string, unknown>>).availability!;
  availability.credentialSurfaceProfile = {
    status: 'success',
    inputs: {
      categories: { password: 1, email: 1, username: 0, one_time_code: 0, payment: 0 },
    },
  };
  const replay = await parseLookupEvidenceReplay(JSON.stringify(document));
  assert.equal(replay.schemaVersion, LOOKUP_EVIDENCE_SCHEMA_VERSION);
});

test('current readers reject type-invalid and over-bound normalized registration facts', async () => {
  const rdapDocument = () => buildLookupEvidence({
    query: 'example.test', type: 'domain', inputHostname: 'example.test',
    registrableDomain: 'example.test',
    rdap: { parsed: { domain: 'example.test' } },
    diagnostics: {
      rdap: { status: 'success', fetchedAt: '2026-08-15T00:00:00.000Z' },
      whois: { status: 'skipped' },
    },
    availability: { applicable: true, state: 'registered', confidence: 'medium' },
  }, { generatedAt: '2026-08-15T00:00:00.000Z', applicationVersion: '1.47.4' });
  const whoisDocument = () => buildLookupEvidence({
    query: 'example.test', type: 'domain', inputHostname: 'example.test',
    registrableDomain: 'example.test',
    whois: { parsed: { domainName: 'example.test' }, chain: [] },
    diagnostics: {
      rdap: { status: 'unsupported' },
      whois: { status: 'complete', queriedAt: '2026-08-15T00:00:00.000Z' },
    },
    availability: { applicable: true, state: 'registered', confidence: 'medium' },
  }, { generatedAt: '2026-08-15T00:00:00.000Z', applicationVersion: '1.47.4' });
  const cases: Array<Readonly<{
    build: () => ReturnType<typeof buildLookupEvidence>;
    mutate: (parsed: Record<string, unknown>) => void;
  }>> = [
    { build: rdapDocument, mutate: (parsed) => { parsed.domain = 7; } },
    { build: rdapDocument, mutate: (parsed) => { parsed.handle = 'x'.repeat(301); } },
    { build: rdapDocument, mutate: (parsed) => { parsed.zoneSigned = 'yes'; } },
    { build: rdapDocument, mutate: (parsed) => { parsed.dnssec = 'invented'; } },
    { build: rdapDocument, mutate: (parsed) => { parsed.startAutnum = 4_294_967_296; } },
    { build: rdapDocument, mutate: (parsed) => { parsed.lifecycle = { createdDateIso: 'not-a-timestamp' }; } },
    { build: whoisDocument, mutate: (parsed) => { parsed.domainName = 42; } },
    { build: whoisDocument, mutate: (parsed) => { parsed.registrar = 'x'.repeat(301); } },
    { build: whoisDocument, mutate: (parsed) => { parsed.statusesTruncated = 'yes'; } },
    { build: whoisDocument, mutate: (parsed) => { parsed.chainStatus = 'invented'; } },
    { build: whoisDocument, mutate: (parsed) => { parsed.lifecycle = { createdDateIso: 'not-a-timestamp' }; } },
  ];
  for (const { build, mutate } of cases) {
    const document = build();
    const sources = document.sources as Record<string, Record<string, unknown>>;
    const positive = sources.rdap?.status === 'success' ? sources.rdap : sources.whois!;
    mutate(positive.parsed as Record<string, unknown>);
    rebuildCurrentRegistryDerivations(document as Record<string, unknown>);
    const serialized = JSON.stringify(document);
    await assert.rejects(
      () => parseLookupEvidenceReplay(serialized),
      /privacy-minimised publication boundary/iu,
    );
    await assert.rejects(
      () => verifyOfflineArtifact(serialized),
      /unsupported|malformed|portable/iu,
    );
  }
});

test('replay projects only exact current homepage metadata and rejects it from legacy schemas', async () => {
  const current = evidence();
  const availability = (current.analysis as Record<string, Record<string, unknown>>).availability!;
  (availability.pageIdentity as Record<string, unknown>).publicationMetadata = pagePublicationMetadataFixture();
  (availability.http as Record<string, unknown>).response = {
    deliveryMetadata: httpDeliveryMetadataFixture(),
  };
  const replay = await parseLookupEvidenceReplay(JSON.stringify(current));
  assert.equal(replay.pagePublicationMetadata?.rows.find((item) => item.id === 'publication.headings')?.value.includes('H1 1'), true);
  assert.equal(replay.httpDeliveryMetadata?.rows.find((item) => item.id === 'delivery.cache.max_age')?.value, '3600 seconds');
  assert.doesNotMatch(JSON.stringify(replay), /must-not-retain|private-header/iu);

  for (const fixture of [JSON.parse(await loadLookupEvidenceV26Fixture()) as Record<string, unknown>]) {
    const legacyAvailability = (fixture.analysis as Record<string, Record<string, unknown>>).availability!;
    legacyAvailability.pageIdentity = {
      ...((legacyAvailability.pageIdentity as Record<string, unknown> | undefined) ?? {}),
      publicationMetadata: pagePublicationMetadataFixture(),
    };
    await assert.rejects(
      () => parseLookupEvidenceReplay(JSON.stringify(fixture)),
      /Legacy Lookup evidence cannot contain homepage metadata/iu,
    );
  }

  ((availability.pageIdentity as Record<string, unknown>).publicationMetadata as Record<string, unknown>).version = 2;
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(current)),
    /publication metadata is malformed or unsupported/iu,
  );
});

test('replay rejects current homepage metadata beneath unavailable parent sources', async () => {
  for (const family of ['page', 'http'] as const) {
    const withoutChild = evidence();
    const withoutAvailability = (withoutChild.analysis as Record<string, Record<string, unknown>>).availability!;
    (withoutAvailability[family === 'page' ? 'pageIdentity' : 'http'] as Record<string, unknown>).status = 'error';
    await assert.doesNotReject(() => parseLookupEvidenceReplay(JSON.stringify(withoutChild)));

    const withChild = evidence();
    const availability = (withChild.analysis as Record<string, Record<string, unknown>>).availability!;
    if (family === 'page') {
      const page = availability.pageIdentity as Record<string, unknown>;
      page.status = 'error';
      page.publicationMetadata = pagePublicationMetadataFixture();
    } else {
      const http = availability.http as Record<string, unknown>;
      http.status = 'error';
      http.response = { deliveryMetadata: httpDeliveryMetadataFixture() };
    }
    await assert.rejects(
      () => parseLookupEvidenceReplay(JSON.stringify(withChild)),
      /metadata contradicts its parent source state/iu,
    );
  }
});

test('replay verifies an explicitly supplied checksum and rejects a mismatch', async () => {
  const input = JSON.stringify(evidence());
  const calculated = await parseLookupEvidenceReplay(input);
  const verified = await parseLookupEvidenceReplay(input, {
    expectedSha256: calculated.digestSha256.toUpperCase(),
  });
  assert.equal(verified.digestVerified, true);
  await assert.rejects(
    () => parseLookupEvidenceReplay(input, { expectedSha256: '0'.repeat(64) }),
    /does not match/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(input, { expectedSha256: 'invalid' }),
    /64 hexadecimal/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(input, { expectedSha256: `${calculated.digestSha256}0` }),
    /64 hexadecimal/u,
  );
});

test('byte replay keeps the selected file checksum separate from UTF-8 decoding', async () => {
  const text = JSON.stringify(evidence());
  const marked = Buffer.from(`\uFEFF${text}`);
  const expectedSha256 = createHash('sha256').update(marked).digest('hex');
  const original = await parseLookupEvidenceReplay(text);
  const replay = await parseLookupEvidenceReplay(marked, { expectedSha256 });
  assert.equal(replay.digestVerified, true);
  assert.equal(replay.digestSha256, expectedSha256);
  assert.notEqual(replay.digestSha256, original.digestSha256);
  assert.deepEqual(replay.facts, original.facts);
  await assert.rejects(parseLookupEvidenceReplay(marked, { expectedSha256: original.digestSha256 }), /does not match/u);
  await assert.rejects(parseLookupEvidenceReplay(Uint8Array.of(0xff)), /valid UTF-8/u);
});

test('replay preserves unavailable registry states and rejects diagnostic contradictions', async () => {
  const exported = buildLookupEvidence({
    query: 'example.test',
    type: 'domain',
    inputHostname: 'example.test',
    registrableDomain: 'example.test',
    diagnostics: {
      rdap: { status: 'unsupported' },
      whois: { status: 'skipped' },
    },
    availability: { applicable: true, state: 'unknown', confidence: 'low' },
  }, { generatedAt: '2026-07-31T00:00:00.000Z', applicationVersion: '1.47.1' });
  const replay = await parseLookupEvidenceReplay(JSON.stringify(exported));
  assert.ok(replay.sources.some((source) => source.id === 'rdap' && source.state === 'unsupported'));
  assert.ok(replay.sources.some((source) => source.id === 'whois' && source.state === 'skipped'));
  assert.ok(replay.unknowns.some((item) => item.startsWith('Registry RDAP: unsupported')));
  assert.ok(replay.unknowns.some((item) => item.startsWith('WHOIS: skipped')));

  const contradictory = structuredClone(exported);
  (contradictory.sources as Record<string, Record<string, unknown>>).rdap!.status = 'success';
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(contradictory)),
    /source states contradict/iu,
  );
});

test('builder derives RDAP transport from its bounded endpoint and closes under both current readers', async () => {
  for (const [rdapServer, expectedTransport] of [
    [undefined, null],
    ['http://rdap.example.test/domain/example.test', 'http'],
  ] as const) {
    const exported = buildLookupEvidence({
      query: 'example.test',
      type: 'domain',
      inputHostname: 'example.test',
      registrableDomain: 'example.test',
      rdap: {
        ...(rdapServer ? { rdapServer } : {}),
        transportSecurity: 'https',
        parsed: { domain: 'example.test' },
      },
      diagnostics: {
        rdap: {
          status: 'success',
          transportSecurity: 'https',
          fetchedAt: '2026-08-15T00:00:00.000Z',
        },
        whois: { status: 'skipped' },
      },
      availability: { applicable: true, state: 'registered', confidence: 'medium' },
    }, { generatedAt: '2026-08-15T00:00:00.000Z', applicationVersion: '1.47.4' });
    assert.equal(exported.sources.rdap.transportSecurity, expectedTransport);
    assert.deepEqual(
      exported.sources.rdap,
      projectLookupEvidenceRdapSourcePublication(exported.sources.rdap),
    );
    assert.deepEqual(
      exported.sources.whois,
      projectLookupEvidenceWhoisSourcePublication(exported.sources.whois),
    );
    const serialized = JSON.stringify(exported);
    await assert.doesNotReject(() => parseLookupEvidenceReplay(serialized));
    const verification = await verifyOfflineArtifact(serialized);
    assert.equal(verification.state, 'structure_valid');
  }
});

test('replay attributes complete WHOIS domain and lifecycle facts without marking the source incomplete', async () => {
  const exported = buildLookupEvidence({
    query: 'example.test', type: 'domain', inputHostname: 'example.test',
    registrableDomain: 'example.test', isSubdomain: false,
    diagnostics: {
      rdap: { status: 'unsupported' },
      whois: { status: 'complete', queriedAt: '2026-07-31T00:00:00.000Z' },
      availability: { status: 'complete', resultState: 'registered' },
    },
    whois: {
      parsed: {
        domainName: 'EXAMPLE.TEST', registrar: 'Example Registrar',
        createdDateIso: '2020-01-01T00:00:00.000Z',
        expiryDateIso: '2030-01-01T00:00:00.000Z',
      },
      chain: [{ server: 'whois.example.test', queriedAt: '2026-07-31T00:00:00.000Z', response: 'bounded fixture' }],
    },
    availability: { applicable: true, state: 'registered', confidence: 'medium' },
  }, { generatedAt: '2026-07-31T00:00:00.000Z' });
  const replay = await parseLookupEvidenceReplay(JSON.stringify(exported));
  assert.ok(replay.facts.some((fact) => fact.id === 'registration.domain'
    && fact.value === 'EXAMPLE.TEST' && fact.sourceId === 'whois'));
  assert.ok(replay.facts.some((fact) => fact.id === 'registration.created'
    && fact.value === '2020-01-01T00:00:00.000Z' && fact.sourceId === 'whois'));
  assert.ok(replay.facts.some((fact) => fact.id === 'registration.expires'
    && fact.value === '2030-01-01T00:00:00.000Z' && fact.sourceId === 'whois'));
  assert.ok(!replay.unknowns.some((item) => item.startsWith('WHOIS:')));
});

test('replay never builds positive network relationships from an unavailable network source', async () => {
  const document = evidence();
  (document.sources as Record<string, unknown>).network = {
    contextVersion: 1, version: 1, status: 'unsupported', observedAt: null,
    scanMode: null, source: null, durationMs: null, complete: false, truncated: false,
    limitations: [], diagnostics: null, detail: 'Unavailable fixture',
    endpoint: { address: '192.0.2.10', family: 4, selectedFrom: 'dns_a' },
    rdap: null,
    network: { handle: null, name: 'Injected network', holder: null, cidrs: ['192.0.2.0/24'], startAddress: null, endAddress: null, country: null, networkType: null, databaseUpdatedAt: null },
  };
  const replay = await parseLookupEvidenceReplay(JSON.stringify(document));
  assert.ok(!replay.graph.nodes.some((node) => ['192.0.2.10', 'Injected network', '192.0.2.0/24'].includes(node.label)));
  assert.ok(!replay.graph.edges.some((edge) => ['observed-endpoint', 'registered-with', 'publishes-prefix'].includes(edge.kind)));
});

test('replay fails closed for foreign, future, malformed, and oversized documents', async () => {
  await assert.rejects(() => parseLookupEvidenceReplay('{'), /valid JSON/u);
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence()).replace(
      `"schemaVersion":${LOOKUP_EVIDENCE_SCHEMA_VERSION}`,
      `"nonFinite":1e400,"schemaVersion":${LOOKUP_EVIDENCE_SCHEMA_VERSION}`,
    )),
    /contains a non-finite number/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({ schema: 'other' }))),
    /not a WHOISleuth/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({ schemaVersion: LOOKUP_EVIDENCE_SCHEMA_VERSION + 1 }))),
    /Only Lookup evidence schema/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay('x'.repeat(LOOKUP_EVIDENCE_REPLAY_MAX_BYTES + 1)),
    /limited to 5 MB/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({
      extra: Array.from({ length: LOOKUP_EVIDENCE_REPLAY_MAX_ENTRIES + 1 }, () => null),
    }))),
    /(?:over-bound array|20000-value limit|container with more than 10000 items)/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({
      extra: Array.from({ length: LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS + 1 }, () => null),
    }))),
    /(?:over-bound array|container with more than 10000 items)/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({
      extra: 'x'.repeat(LOOKUP_EVIDENCE_PORTABLE_MAX_STRING_LENGTH + 1),
    }))),
    /over-bound string/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({
      extra: { ['x'.repeat(LOOKUP_EVIDENCE_PORTABLE_MAX_KEY_LENGTH + 1)]: true },
    }))),
    /(?:over-bound object|container with more than 10000 items)/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({
      extra: Object.fromEntries(Array.from(
        { length: LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS + 1 },
        (_, index) => [`key-${index}`, null],
      )),
    }))),
    /(?:over-bound object|container with more than 10000 items)/u,
  );
  await assert.rejects(
    () => parseLookupEvidenceReplay(JSON.stringify(evidence({ extra: { 'unsafe\u0000key': true } }))),
    /over-bound object/u,
  );
});
