import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { getStore } from '@netlify/blobs';
import { createNetlifyBlobTextStore, type NetlifyBlobStore } from '../lib/netlify-versioned-text-store.mts';
import { createRetainedLookupSourceReader } from '../lib/retained-source-reader.mts';
import { MAX_EDITION_STATE_BYTES, parseEditionState, runSourceEditionCycle } from '../lib/retained-source-channel.mts';
import { admitRetainedSourceData, prepareRetainedSourceData, type EditionFile } from '../lib/retained-source-data.mts';
import { assessAutomaticSourceEdition, readAutomaticPublisher } from '../lib/retained-source-refresh.mts';
import { observeReviewCandidate } from '../lib/retained-source-candidates.mts';
import { IANA_REGISTRAR_SOURCE_URL, ICANN_COMPLIANCE_SOURCE_URL } from '../lib/registrar-standing-catalogue-contract.mts';
import { buildRegistrarStandingSnapshot } from '../lib/registrar-standing-source.mts';
import { buildCommonInfrastructureSnapshot, DEFAULT_UPSTREAM_COMMIT } from '../lib/common-infrastructure-source.mts';
import { OFFICIAL_CLOUD_RANGE_URLS } from '../packages/contracts/common-infrastructure.mts';
import { HOSTED_INFRASTRUCTURE_EDITION_PATH, SOURCE_EDITION_DIGEST_HEADER } from '../packages/contracts/retained-source-edition.mts';
import { digestSourceEdition } from '../packages/evidence/retained-source-edition.mts';
import { CLOUDFLARE_RANGE_URLS } from '../packages/relationships/common-infrastructure-health.mts';
import { infrastructureSource } from './fixtures/common-infrastructure-sources.mts';
import { buildSslblSnapshotData, parseSslblCertificateCsv } from '../lib/sslbl-source.mts';
import { KEV_SOURCE_URL, MAX_KEV_SOURCE_BYTES, parseKevSource } from '../lib/cisa-kev-source.mts';
import { runRetainedSourceRefresh } from '../netlify/functions/retained-source-refresh.mts';
import { config as infrastructureConfig, createInfrastructureEditionHandler } from '../netlify/functions/infrastructure-edition.mts';
import { prepareSourceEdition } from '../tools/source-edition-prepare.mts';
import { runCli } from '../cli/runner.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { readSourceCache, writeSourceCache } from '../cli/source-cache.mts';
import { analyzeBrowserLibraries } from '../lib/browser-library-profile.mts';
import { createLookupHandler } from '../netlify/functions/lookup.mts';
import { createLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { runUnifiedLookup } from '../lib/lookup.mts';
import { buildSessionCookie, createSessionToken } from '../lib/auth.mts';
import type { safeFetchDetailed } from '../lib/safe-fetch.mts';

const NOW = new Date('2026-11-15T09:00:00.000Z');
const CVE_ONE = 'CVE-2026-12345';
const CVE_TWO = 'CVE-2026-12346';
const kevEdition = (raw: string) => prepareRetainedSourceData('kev', parseKevSource(raw), NOW);
const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const PROD = { deploy: { context: 'production' } };
const PREVIEW = { deploy: { context: 'deploy-preview' } };
const TARGET = 'example.test';
const CERTIFICATE = { certificate: { fingerprintSha1: SECOND } };
const ssl = (day: number, ...prints: string[]) => `# Last updated: 2026-11-${day} 08:00:00 UTC\n`
  + prints.map(print => `2026-11-13 08:00:00,${print},Synthetic\n`).join('');
const kev = (day: number, ...ids: string[]) => JSON.stringify({
  catalogVersion: `2026.11.${day}`, dateReleased: `2026-11-${day}T08:00:00.000Z`, count: ids.length,
  vulnerabilities: ids.map(cveID => ({ cveID })),
});
const edition = async (raw: string) => prepareRetainedSourceData('sslbl',
  buildSslblSnapshotData(parseSslblCertificateCsv(raw), NOW.toISOString()), NOW);
const active = (current: EditionFile | null, previous: EditionFile | null = null) => JSON.stringify({ version: 1, current, previous });

test('offline saved certificate review distinguishes edition membership from an observed change', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'certificate-review-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const current = await edition(ssl(15, FIRST, SECOND)), old = await edition(ssl(14, FIRST));
  const cache = join(dir, 'previous.json'), selected = join(dir, 'edition.json');
  await writeFile(cache, writeSourceCache({ source: 'sslbl', current: old, lastAttemptAt: NOW.toISOString() }));
  await writeFile(selected, current.text);
  const host = 'portal.example.test', observedAt = '2026-11-13T18:00:00.000Z';
  const lookup = (certificate: object, sniHost = host) => serializeCliLookupDocument(buildCliLookupDocument(host, classifyQuery(host), {
    availability: { domain: TARGET, observationHostname: host, state: 'registered', tls: { status: 'success', observedAt, sniHost, certificate } },
    rdap: { parsed: {} }, whois: {}, diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
  }, observedAt, 'deep'));
  const run = async (saved: string, flags: string[], clock = NOW) => {
    let stdout = '', stderr = '';
    const code = await runCli(['view', 'lookup.json', '--json', ...flags], { readDiffInput: () => saved, now: () => clock.toISOString(),
      runUnifiedLookup: () => assert.fail('Offline review must not collect'), sourcePublisherFetch: () => assert.fail('Offline review must not refresh'),
      stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } } });
    return { code, stdout, stderr };
  };
  const saved = lookup(CERTIFICATE.certificate), flags = ['--source-edition', selected, '--source-digest', current.digest];
  const result = await run(saved, [...flags, '--previous', cache]);
  assert.equal(result.code, 0, result.stderr);
  const reviewed = JSON.parse(result.stdout);
  assert.equal(reviewed.change, 'newly_listed_between_editions');
  assert.deepEqual([reviewed.observationHostname, reviewed.observedAt, reviewed.reviewedAt], [host, observedAt, NOW.toISOString()]);
  assert.equal(reviewed.current.editionDigest, current.digest);
  assert.equal(reviewed.previous.membership, 'not_listed');
  assert.equal(JSON.parse((await run(saved, flags)).stdout).change, 'not_comparable');
  assert.equal(JSON.parse((await run(saved, ['--source-cache', cache, '--previous', cache])).stdout).change, 'not_comparable');
  const expired = JSON.parse((await run(saved, [...flags, '--previous', cache], new Date('2027-02-01T00:00:00Z'))).stdout);
  assert.equal(expired.current.health, 'expired'); assert.equal(expired.change, 'not_comparable');
  for (const other of [lookup({ fingerprintSha256: SECOND.padEnd(64, 'b') }), lookup(CERTIFICATE.certificate, TARGET)]) {
    const report = JSON.parse((await run(other, [...flags, '--previous', cache])).stdout);
    assert.equal(report.current.membership, 'inconclusive'); assert.equal(report.change, 'not_comparable');
  }
  assert.equal(JSON.parse((await run(lookup(CERTIFICATE.certificate, TARGET), flags)).stdout).observedAt, null);
  assert.notEqual((await run(saved, ['--source-edition', selected, '--source-digest', old.digest])).code, 0);
  assert.equal(await readFile(selected, 'utf8'), current.text);
});
const control = (value: object) => JSON.stringify({ version: 1, ...value });

function blobs() {
  let revision = 0;
  const values = new Map<string, { value: string; etag: string }>();
  const reads: string[] = [];
  const seed = (key: string, value: string) => values.set(key, { value, etag: String(++revision) });
  const backend: NetlifyBlobStore = {
    async getWithMetadata(key, options) {
      reads.push(key);
      assert.deepEqual(options, { consistency: 'strong', type: 'stream' });
      const existing = values.get(key);
      return existing ? { etag: existing.etag, data: new Response(existing.value).body } : null;
    },
    async set(key, value, options) {
      const current = values.get(key);
      if ('onlyIfNew' in options ? current : current?.etag !== options.onlyIfMatch) return { modified: false };
      seed(key, value);
      return { modified: true };
    },
  };
  return { seed, reads, get: (key: string) => values.get(key)?.value ?? null, store: createNetlifyBlobTextStore(backend, MAX_EDITION_STATE_BYTES) };
}

test('only opted-in production runs the target-free scheduler; an accepted edition and rollback change the same lookup reader', async () => {
  const source = blobs();
  const initial = await kevEdition(kev(14, CVE_ONE));
  source.seed('state/kev', active(initial));
  source.seed('control/kev', control({ action: 'automatic' }));
  source.seed('control/sslbl', control({ action: 'automatic' }));
  let downloads = 0;
  const options = {
    enabled: '1', now: NOW, openStore: () => source.store,
    readPublisher: async (id: string) => {
      assert.equal(id, 'kev');
      downloads++;
      return kev(15, CVE_ONE, CVE_TWO);
    },
  };
  assert.deepEqual(await runRetainedSourceRefresh(PREVIEW, options), []);
  assert.deepEqual(await runRetainedSourceRefresh(PROD, { ...options, enabled: '0' }), []);
  assert.equal(source.reads.length, 0);
  let readTime = NOW.getTime();
  const read = createRetainedLookupSourceReader(options.openStore, () => readTime);
  const hasSecond = async () => (await read()).kev?.identifiers.includes(CVE_TWO);
  assert.equal(await hasSecond(), false);
  const [first, second] = await Promise.all([runRetainedSourceRefresh(PROD, options), runRetainedSourceRefresh(PROD, options)]);
  assert.equal(downloads, 1);
  assert.deepEqual([first[0]?.status, second[0]?.status].sort(), ['not_due', 'updated']);
  const promoted = parseEditionState(source.get('state/kev')).current!;
  assert.notEqual(promoted.digest, initial.digest);
  readTime += 10 * 60_000;
  assert.equal(await hasSecond(), true);
  source.seed('control/kev', control({ action: 'rollback', from: promoted.digest, digest: initial.digest }));
  assert.equal((await runRetainedSourceRefresh(PROD, options))[0]?.status, 'rolled_back');
  readTime += 10 * 60_000;
  assert.equal(await hasSecond(), false);
  assert.equal((await runRetainedSourceRefresh(PROD, options))[0]?.status, 'unchanged');
  assert.equal(downloads, 1);
  assert.deepEqual(first.map(item => item.source), ['kev', 'registrar', 'infrastructure']);
  assert.ok(!source.reads.some(key => key.endsWith('/sslbl')));
});

test('after an ambiguous edition write only an exact read confirms the outcome, without another fetch or write', async () => {
  const candidate = await prepareRetainedSourceData('registrar', buildRegistrarStandingSnapshot({
    registrarRows: [{ id: 2, status: 'Accredited' }], notices: [],
  }, { generatedAt: '2026-11-14T09:00:00.000Z', ianaObservedAt: '2026-11-14T09:00:00.000Z', catalogueYear: 2026 }), NOW);
  for (const stage of [true, false]) {
    const destination = stage ? 'staged/registrar' : 'state/registrar';
    const success = stage ? 'staged' : 'updated';
    for (const [fault, status, reads] of [
      ['none', success, 0], ['lost', success, 1], ['resent', success, 1], ['conflict', 'conflict', 1],
      ['changed', 'unavailable', 1], ['offline', 'unavailable', 1], ['resent_offline', 'unavailable', 1],
      ['cancelled', 'unavailable', 0],
    ] as const) {
      const db = blobs(), controller = new AbortController();
      db.seed('control/registrar', control(stage ? { action: 'stage' } : { action: 'promote', from: null, digest: candidate.digest }));
      db.seed('candidate/registrar', candidate.text);
      let observed = 0, writes = 0, checked = 0;
      const result = await runSourceEditionCycle({
        source: 'registrar', now: NOW, signal: controller.signal,
        observe: async () => { throw new Error('Unexpected refresh'); },
        observeCandidate: async () => { observed += 1; return candidate; },
        store: {
          async read(key, options) {
            if (writes) {
              checked++;
              assert.equal(key, destination);
              if (fault === 'offline' || fault === 'resent_offline') throw new Error('Read failed');
            }
            return db.store.read(key, options);
          },
          async compareAndSet(key, version, text, options) {
            if (key !== destination) return db.store.compareAndSet(key, version, text, options);
            writes++;
            if (fault === 'conflict') return false;
            const saved = await db.store.compareAndSet(key, version, text, options);
            if (fault === 'none') return saved;
            if (fault === 'resent' || fault === 'resent_offline') return false;
            if (fault === 'cancelled') controller.abort();
            if (fault === 'changed') db.seed(key, text + ' ');
            throw new Error('Reply lost');
          },
        },
      });
      assert.deepEqual([result.status, observed, writes, checked], [status, Number(stage), 1, reads], destination + ': ' + fault);
      if (result.status === success || fault === 'resent_offline') assert.equal(db.get(destination), stage ? candidate.text : active(candidate));
    }
  }
});

test('a lost fetch-slot reply cannot be recovered as permission to collect', async () => {
  const db = blobs();
  db.seed('control/kev', control({ action: 'automatic' }));
  let writes = 0, observations = 0;
  const result = await runSourceEditionCycle({
    source: 'kev', now: NOW, signal: new AbortController().signal,
    observe: async () => { observations++; return 'unchanged'; },
    store: {
      read: (key, options) => db.store.read(key, options),
      async compareAndSet(key, version, text, options) {
        writes++;
        await db.store.compareAndSet(key, version, text, options);
        throw new Error('Reply lost');
      },
    },
  });
  assert.equal(result.status, 'unavailable');
  assert.equal(db.get('attempt/kev'), NOW.toISOString());
  assert.deepEqual([writes, observations], [1, 0]);
  assert.deepEqual(db.reads, ['control/kev', 'state/kev', 'attempt/kev']);
});

test('rejects removals, tampered candidates and control races without replacing the active bytes', async () => {
  const source = blobs();
  const original = await kevEdition(kev(14, CVE_ONE, CVE_TWO));
  const candidate = await kevEdition(kev(15, CVE_ONE));
  source.seed('state/kev', active(original));
  const options = { source: 'kev' as const, store: source.store, now: NOW, signal: new AbortController().signal,
    observe: async () => assessAutomaticSourceEdition('kev', kev(15, CVE_ONE), original, NOW) };
  source.seed('control/kev', control({ action: 'automatic' }));
  assert.equal((await runSourceEditionCycle(options)).status, 'review_required');
  source.seed('control/kev', control({ action: 'promote', from: original.digest, digest: candidate.digest }));
  source.seed('candidate/kev', candidate.text + ' ');
  assert.equal((await runSourceEditionCycle(options)).status, 'unavailable');
  assert.equal(parseEditionState(source.get('state/kev')).current?.digest, original.digest);
  source.seed('candidate/kev', candidate.text);
  const racingStore = {
    ...source.store,
    async read(key: string) {
      if (key === 'candidate/kev') source.seed('control/kev', control({ action: 'hold' }));
      return source.store.read(key);
    },
  };
  assert.equal((await runSourceEditionCycle({ ...options, store: racingStore })).status, 'conflict');
  assert.equal(parseEditionState(source.get('state/kev')).current?.digest, original.digest);
  source.seed('control/kev', control({ action: 'promote', from: original.digest, digest: candidate.digest }));
  assert.equal((await runSourceEditionCycle(options)).status, 'updated');
  // Recovery is possible even when the active bytes have since been damaged.
  source.seed('state/kev', active({ ...candidate, text: 'damaged' }, original));
  source.seed('control/kev', control({ action: 'rollback', from: candidate.digest, digest: original.digest }));
  assert.equal((await runSourceEditionCycle(options)).status, 'rolled_back');
  assert.deepEqual(parseEditionState(source.get('state/kev')), { version: 1, current: original, previous: null });
});

test('coalesces source reads and distinguishes a short provider outage from a successful fallback to bundled data', async () => {
  const source = blobs();
  const initial = await kevEdition(kev(14, CVE_ONE, CVE_TWO));
  source.seed('state/kev', active(initial));
  let time = NOW.getTime();
  let down = false;
  const read = createRetainedLookupSourceReader(() => {
    if (down) throw new Error('storage offline');
    return source.store;
  }, () => time);
  assert.ok((await Promise.all([read(), read()])).every(result => result.kev?.identifiers.length === 2));
  assert.deepEqual(source.reads.sort(), ['state/kev', 'state/registrar']);
  time += 10 * 60_000;
  down = true;
  assert.equal((await read()).kev?.identifiers.length, 2);
  time = NOW.getTime() + 60 * 60_000 - 1;
  assert.equal((await read()).kev?.identifiers.length, 2);
  time += 1;
  assert.equal((await read()).kev, undefined);
  down = false;
  time += 60_000;
  source.seed('state/kev', active(initial));
  assert.ok((await read()).kev);
  source.seed('state/kev', active(null, initial));
  time += 10 * 60_000;
  assert.equal((await read()).kev, undefined);
});

test('revalidates a verified edition without a body, and discards changed invalid or deleted state', async () => {
  const first = await kevEdition(kev(14, CVE_ONE));
  const next = await kevEdition(kev(15, CVE_ONE, CVE_TWO));
  let upstream: { etag: string; text: string } | null = { etag: '"v1"', text: active(first) };
  let conflictingConfirmation = false;
  let time = NOW.getTime();
  const requests: (string | null)[] = [];
  let transfers = 0;
  const backend = getStore({
    name: 'fixture-editions', siteID: 'fixture-site', token: '<example-token>',
    edgeURL: 'https://cache.example', uncachedEdgeURL: 'https://blobs.example',
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.equal(url.origin, 'https://blobs.example');
      if (!url.pathname.endsWith('/state/kev')) return new Response(null, { status: 404 });
      const tag = new Headers(init?.headers).get('if-none-match');
      requests.push(tag);
      if (!upstream) return new Response(null, { status: 404 });
      if (conflictingConfirmation) return new Response(null, { status: 304, headers: { etag: '"conflicting"' } });
      const headers = { etag: upstream.etag };
      if (tag === upstream.etag) return new Response(null, { status: 304, headers });
      transfers++;
      return new Response(upstream.text, { headers });
    },
  });
  const read = createRetainedLookupSourceReader(() => createNetlifyBlobTextStore(backend, MAX_EDITION_STATE_BYTES), () => time);
  const expire = () => { time += 10 * 60_000; };
  const admitted = (await read()).kev;
  assert.equal(admitted?.identifiers.length, 1);
  assert.strictEqual((await read()).kev, admitted);
  assert.deepEqual(requests, [null]);
  expire();
  assert.strictEqual((await read()).kev, admitted, 'Do not reparse or renew the publisher provenance.');
  assert.deepEqual(requests, [null, '"v1"']);
  assert.equal(transfers, 1);

  upstream = { etag: '"v2"', text: active(next, first) };
  expire();
  assert.equal((await read()).kev?.identifiers.length, 2);
  assert.equal(requests.at(-1), '"v1"');
  assert.equal(transfers, 2);

  upstream = { etag: '"bad"', text: active({ ...next, text: 'damaged' }, first) };
  expire();
  assert.equal((await read()).kev, undefined);
  assert.equal(requests.at(-1), '"v2"');

  upstream = { etag: '"restored"', text: active(first) };
  expire();
  assert.equal((await read()).kev?.identifiers.length, 1);
  assert.equal(requests.at(-1), null);
  upstream = null;
  expire();
  assert.equal((await read()).kev, undefined);
  assert.equal(requests.at(-1), '"restored"');

  upstream = { etag: '"v3"', text: active(next) };
  expire();
  assert.equal((await read()).kev?.identifiers.length, 2);
  assert.equal(requests.at(-1), null);
  conflictingConfirmation = true;
  expire();
  assert.equal((await read()).kev, undefined, 'A conflicting bodyless response does not justify serving the cached edition.');
  assert.equal(requests.at(-1), '"v3"');
});

test('a fixed publisher response cannot redirect, truncate or introduce invalid UTF-8', async () => {
  const fetcher = (response: Response, redirectLimitReached = false) =>
    (async (url, options, dependencies) => {
      assert.equal(url, KEV_SOURCE_URL);
      assert.ok(options?.signal);
      assert.equal(dependencies?.maxRedirects, 0);
      return { response, redirectLimitReached, finalUrl: url };
    }) as typeof safeFetchDetailed;
  const signal = new AbortController().signal;
  assert.equal(await readAutomaticPublisher('kev', signal, fetcher(new Response('text'))), 'text');
  for (const [response, redirected] of [
    [new Response(null, { status: 301 }), true],
    [new Response('partial', { status: 206 }), false],
    [new Response(new Uint8Array([0xff])), false],
    [new Response('x'.repeat(MAX_KEV_SOURCE_BYTES + 1)), false],
  ] as const) await assert.rejects(readAutomaticPublisher('kev', signal, fetcher(response, redirected)));
});

function publisherFixture(responses: ReadonlyMap<string, () => Response>, visited: string[]) {
  return (async (url, options, dependencies) => {
    assert.equal(dependencies?.maxRedirects, 0);
    assert.ok(options?.signal);
    options.signal.throwIfAborted();
    const respond = responses.get(url);
    assert.ok(respond, `Unexpected source: ${url}`);
    visited.push(url);
    return { response: respond(), finalUrl: url, redirectLimitReached: false };
  }) as typeof safeFetchDetailed;
}

test('stages registrar changes separately from serving and manual candidates, and only promotes the exact selected bytes', async () => {
  const source = blobs();
  const original = await prepareRetainedSourceData('registrar', buildRegistrarStandingSnapshot({
    registrarRows: [{ id: 2, status: 'Accredited' }], notices: [],
  }, { generatedAt: '2026-11-14T09:00:00.000Z', ianaObservedAt: '2026-11-14T09:00:00.000Z', catalogueYear: 2026 }), NOW);
  source.seed('control/registrar', control({ action: 'stage' }));
  source.seed('state/registrar', active(original));
  source.seed('candidate/registrar', original.text);
  const visited: string[] = [];
  let registrarId = 2;
  let otherRegistrarId = 3;
  let addedRegistrar = '';
  let icannStatus = 200;
  const fetcher = publisherFixture(new Map([
    [IANA_REGISTRAR_SOURCE_URL, () => new Response('ID,Registrar Name,Status,RDAP Base URL\n'
      + `${registrarId},Example Registrar,Accredited,\n${otherRegistrarId},Other Registrar,Terminated,\n${addedRegistrar}`)],
    [ICANN_COMPLIANCE_SOURCE_URL, () => new Response(['Termination', 'Suspension', 'Breach', 'Non-Renewal']
      .map(type => `<div id="2026-${type}"><i class="no_result">No notices.</i></div>`).join(''), { status: icannStatus })],
  ]), visited);
  const cycle = async (minutes: number) => (await runRetainedSourceRefresh(PROD, {
    enabled: '1', now: new Date(NOW.getTime() + minutes * 60_000), openStore: () => source.store,
    readCandidate: (id, current, options) => observeReviewCandidate(id, current, { ...options, fetcher }),
  })).find(result => result.source === 'registrar');
  const staged = await cycle(0);
  assert.deepEqual(visited.sort(), [IANA_REGISTRAR_SOURCE_URL, ICANN_COMPLIANCE_SOURCE_URL].sort());
  assert.equal(staged?.status, 'staged');
  const text = source.get('staged/registrar')!;
  assert.equal(staged?.candidateDigest, await digestSourceEdition(text));
  assert.equal(source.get('candidate/registrar'), original.text);
  assert.deepEqual(parseEditionState(source.get('state/registrar')).current, original);
  assert.equal((await cycle(1))?.status, 'not_due');
  assert.equal(visited.length, 2);
  assert.equal((await cycle(6))?.status, 'unchanged');
  registrarId = 4; // Same row count as the staged edition, but a known ID is missing.
  assert.equal((await cycle(12))?.review?.reason, 'publisher_removals');
  icannStatus = 503;
  assert.equal((await cycle(18))?.status, 'unavailable');
  assert.equal(source.get('staged/registrar'), text);
  assert.deepEqual(parseEditionState(source.get('state/registrar')).current, original);
  source.seed('control/registrar', control({ action: 'promote', from: original.digest, digest: `sha256:${'a'.repeat(64)}` }));
  assert.notEqual((await cycle(18))?.status, 'updated');
  source.seed('control/registrar', control({ action: 'promote', from: original.digest, digest: staged?.candidateDigest }));
  assert.equal((await cycle(18))?.status, 'updated');
  const read = createRetainedLookupSourceReader(() => source.store, () => NOW.getTime() + 18 * 60_000);
  assert.equal((await read()).registrar?.iana.encodedStatuses, '2:A,3:T');

  // A maintainer reviews a subsequent removal and promotes it manually. The
  // old staged bytes stay in their slot; they must not overrule that decision.
  const reviewed = await prepareRetainedSourceData('registrar', buildRegistrarStandingSnapshot({
    registrarRows: [{ id: 2, status: 'Accredited' }, { id: 4, status: 'Terminated' }], notices: [],
  }, { generatedAt: NOW.toISOString(), ianaObservedAt: NOW.toISOString(), catalogueYear: 2026 }), NOW);
  source.seed('candidate/registrar', reviewed.text);
  source.seed('control/registrar', control({ action: 'promote', from: staged?.candidateDigest, digest: reviewed.digest }));
  assert.equal((await cycle(18))?.status, 'updated');
  assert.equal(source.get('staged/registrar'), text);
  registrarId = 2;
  otherRegistrarId = 4;
  addedRegistrar = '5,New Registrar,Accredited,\n';
  icannStatus = 200;
  source.seed('control/registrar', control({ action: 'stage' }));
  assert.equal((await cycle(24))?.status, 'staged');
  assert.deepEqual(parseEditionState(source.get('state/registrar')).current, reviewed);
});

test('stops the other registrar request when a required publisher is unavailable', async (t) => {
  const parent = new AbortController();
  t.after(() => parent.abort());
  const siblings: AbortSignal[] = [];
  const fetcher = (async (url, options) => {
    const signal = options?.signal;
    assert.ok(signal);
    if (url === IANA_REGISTRAR_SOURCE_URL) {
      return { response: new Response('unavailable', { status: 503 }), finalUrl: url };
    }
    assert.equal(url, ICANN_COMPLIANCE_SOURCE_URL);
    siblings.push(signal);
    return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }) as typeof safeFetchDetailed;
  assert.equal(await observeReviewCandidate('registrar', null, { now: NOW, signal: parent.signal, fetcher }), 'unavailable');
  assert.equal(siblings[0]?.aborted, true);
});

function infrastructurePublisher(visited: string[], options: { cloudRelease: number; edge: string }) {
  const ranges = ['192.0.2.0/24', '2001:db8::/32'];
  return publisherFixture(new Map([
    [OFFICIAL_CLOUD_RANGE_URLS['amazon-aws'], () => new Response(infrastructureSource('amazon-aws', options.cloudRelease, ranges))],
    [OFFICIAL_CLOUD_RANGE_URLS['google-gcp'], () => new Response(infrastructureSource('google-gcp', options.cloudRelease, ranges))],
    [`https://raw.githubusercontent.com/MISP/misp-warninglists/${DEFAULT_UPSTREAM_COMMIT}/lists/cloudflare/list.json`,
      () => new Response(infrastructureSource('cloudflare', 20261010, ranges))],
    [CLOUDFLARE_RANGE_URLS[0]!, () => new Response(`${options.edge}\n`)],
    [CLOUDFLARE_RANGE_URLS[1]!, () => new Response(`${ranges[1]}\n`)],
  ]), visited);
}

test('prepares a complete infrastructure edition without relabelling publication dates and holds a changed pinned edge list', async () => {
  const visited: string[] = [];
  const publisher = { edge: '192.0.2.0/24', cloudRelease: 20261114 };
  const fetcher = infrastructurePublisher(visited, publisher);
  const observe = (prior: EditionFile | null, now = NOW) => observeReviewCandidate('infrastructure', prior, {
    now, signal: new AbortController().signal, fetcher,
  });
  const options = { now: () => NOW, fetchImpl: async (url: string, init: RequestInit) => (await fetcher(url, init, { maxRedirects: 0 })).response };
  const bootstrap = await prepareRetainedSourceData('infrastructure', await buildCommonInfrastructureSnapshot(DEFAULT_UPSTREAM_COMMIT, options), NOW);
  visited.length = 0;
  publisher.cloudRelease = 20261115;
  const next = await observe(bootstrap);
  assert.ok(typeof next === 'object' && 'digest' in next);
  assert.equal(new Set(visited).size, 5);
  assert.equal(await observe(next), 'unchanged');
  const admitted = await admitRetainedSourceData(next, 'infrastructure', NOW);
  assert.equal(admitted.source, 'infrastructure');
  if (admitted.source === 'infrastructure') {
    assert.equal(admitted.data.sources.find(source => source.id === 'cloudflare')?.sourceDate, '2026-10-10');
    assert.equal(admitted.data.sources.find(source => source.id === 'amazon-aws')?.sourceDate, '2026-11-15');
  }
  publisher.edge = '198.51.100.0/24';
  assert.deepEqual(await observe(bootstrap), { reason: 'publisher_revision' });
});

test('only a current activated infrastructure edition can be read by an authenticated production request', async (t) => {
  t.mock.method(Date, 'now', () => NOW.getTime());
  const previous = { SITE_PASSWORD: process.env.SITE_PASSWORD, SESSION_SECRET: process.env.SESSION_SECRET };
  process.env.SITE_PASSWORD = 'test-only-secret';
  process.env.SESSION_SECRET = 'test-only-session-signing-secret';
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  } });
  const fetcher = infrastructurePublisher([], { cloudRelease: 20261115, edge: '192.0.2.0/24' });
  const snapshot = await buildCommonInfrastructureSnapshot(DEFAULT_UPSTREAM_COMMIT, {
    now: () => NOW, fetchImpl: async (url, init) => (await fetcher(url, init, { maxRedirects: 0 })).response,
  });
  const file = await prepareRetainedSourceData('infrastructure', snapshot, NOW);
  const retained = blobs();
  retained.seed('staged/infrastructure', file.text);
  const cookie = buildSessionCookie(createSessionToken()).split(';')[0]!;
  const url = `https://example.test${HOSTED_INFRASTRUCTURE_EDITION_PATH}`;
  assert.equal(new URL(url).pathname, infrastructureConfig.path);
  const request = (headers = {}, suffix = '', method = 'GET') => new Request(url + suffix, {
    method, headers: { host: 'example.test', 'x-nf-client-connection-ip': '198.51.100.20', cookie, 'sec-fetch-site': 'same-origin', ...headers },
  });
  let time = NOW;
  const handler = createInfrastructureEditionHandler({ now: () => time, enabled: '1', openStore: () => retained.store });
  assert.equal((await handler(request({ cookie: '' }), PROD)).status, 401);
  assert.equal((await handler(request({ 'sec-fetch-site': 'cross-site' }), PROD)).status, 403);
  assert.equal((await handler(request({}, '', 'POST'), PROD)).status, 405);
  assert.equal((await handler(request({}, '?target=example.test'), PROD)).status, 400);
  assert.equal((await handler(request(), PREVIEW)).status, 404);
  assert.deepEqual(retained.reads, []);
  assert.equal((await handler(request(), PROD)).status, 404, 'A staged candidate is not an activated edition.');
  retained.seed('state/infrastructure', active(file));
  const response = await handler(request(), PROD);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get(SOURCE_EDITION_DIGEST_HEADER), file.digest);
  assert.equal(await response.text(), file.text);
  time = new Date('2027-01-01T00:00:00.000Z');
  assert.equal((await handler(request(), PROD)).status, 409);
  retained.seed('state/infrastructure', active({ ...file, text: file.text + ' ' }));
  assert.equal((await handler(request(), PROD)).status, 503);
  assert.deepEqual(new Set(retained.reads), new Set(['state/infrastructure']));
  for (let run = 0; run < 6; run += 1) await handler(request(), PROD);
  const restricted = await handler(request(), PROD);
  assert.equal(restricted.status, 429);
  assert.ok(Number(restricted.headers.get('retry-after')) > 0);
  assert.equal(retained.reads.length, 10);
});

test('edition preparation and CLI admission preserve an exact local digest and reject invalid data before collection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'retained-edition-test-'));
  try {
    const input = join(dir, 'feed.json');
    const output = join(dir, 'edition.json');
    await writeFile(input, kev(15, 'CVE-2019-11358'));
    const prepared = await prepareSourceEdition(['kev', output, input], NOW);
    let count = 0;
    const stdout = { write: () => {} };
    let errors = '';
    const deps = {
      stdout, stderr: { write: (value: string | Uint8Array) => { errors += String(value); } }, now: () => NOW.toISOString(),
      async runUnifiedLookup(_target: unknown, options?: Parameters<typeof runUnifiedLookup>[1]) {
        count++;
        assert.deepEqual(options?.sourceEditions?.kev?.identifiers, ['CVE-2019-11358']);
        return { rdap: { parsed: {} }, whois: {}, availability: { applicable: true, state: 'registered' },
          diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } } };
      },
    };
    const flags = ['--source-edition', output, '--source-digest', prepared.digest];
    assert.equal(await runCli(['lookup', TARGET, '--deep', '--json', ...flags], deps), 0, errors);
    const before = await readFile(output, 'utf8');
    await assert.rejects(prepareSourceEdition(['kev', output, input], NOW));
    assert.equal(await readFile(output, 'utf8'), before);
    await writeFile(output, before + ' ');
    assert.equal(await runCli(['lookup', TARGET, '--deep', '--json', ...flags], deps), 2);
    assert.equal(await runCli(['lookup', TARGET, ...flags], deps), 2);
    assert.equal(await runCli(['lookup', TARGET, '--deep', '--plan', ...flags], deps), 2);
    assert.equal(count, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('known-exploited updates use existing advisory matching and preserve edition provenance', async () => {
  const older = await prepareRetainedSourceData('kev', parseKevSource(kev(14, 'CVE-2026-12345')), NOW);
  const html = '<script src="/jquery-3.3.1.min.js"></script>';
  const candidate = await assessAutomaticSourceEdition('kev', kev(15, 'CVE-2026-12345', 'CVE-2019-11358'), older, NOW);
  assert.equal(typeof candidate, 'object');
  assert.deepEqual(await assessAutomaticSourceEdition('kev', kev(15, 'CVE-2019-11358'), older, NOW),
    { reason: 'publisher_removals', added: 1, removed: 1 });
  const newData = parseKevSource(kev(15, 'CVE-2026-12345', 'CVE-2019-11358'));
  const profile = await analyzeBrowserLibraries({ html, knownExploitedEdition: newData, observedAt: NOW.toISOString() });
  assert.equal(profile.knownExploitedCatalog.version, '2026.11.15');
  assert.ok(profile.findings.some(item => item.knownExploitedIdentifiers.includes('CVE-2019-11358')));
});

test('a retired certificate sync never contacts a publisher or touches an existing cache', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'historical-source-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'certificate-cache.json');
  const old = await edition(ssl(14, FIRST));
  const cache = writeSourceCache({ source: 'sslbl', current: old, lastAttemptAt: NOW.toISOString() });
  await writeFile(path, cache);
  const visited: string[] = [];
  let errors = '';
  const result = await runCli(['sources', 'sync', 'sslbl', path], {
    sourcePublisherFetch: publisherFixture(new Map(), visited),
    stderr: { write(value: string) { errors += value; } },
  });
  assert.equal(result, 4);
  assert.match(errors, /historical only/u);
  assert.deepEqual(visited, []);
  assert.equal(await readFile(path, 'utf8'), cache);
  assert.equal((await readSourceCache(cache, NOW, 'sslbl')).cache.current?.digest, old.digest);
  const file = join(dir, 'edition.json');
  await writeFile(file, old.text);
  let collected = false;
  for (const flags of [['--source-cache', path], ['--source-edition', file, '--source-digest', old.digest]]) {
    const code = await runCli(['lookup', TARGET, '--deep', ...flags], {
      now: () => NOW.toISOString(),
      stderr: { write() {} },
      async runUnifiedLookup() { collected = true; throw new Error('Unexpected collection.'); },
    });
    assert.equal(code, 2);
    assert.equal(collected, false);
  }
});

test('CLI source sync updates the explicitly selected cache, preserves verified bytes on failures, and Lookup reads it without refreshing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'source-sync-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'kev-cache.json');
  const first = await kevEdition(kev(14, CVE_ONE));
  await writeFile(path, writeSourceCache({ source: 'kev', current: first, lastAttemptAt: '2026-11-14T09:00:00.000Z' }));
  const visited: string[] = [];
  let now = NOW;
  let feed = kev(15, CVE_ONE, CVE_TWO);
  let status = 200;
  let errors = '';
  let stdout = '';
  let inspected = 0;
  const deps = {
    now: () => now.toISOString(), sourcePublisherFetch: publisherFixture(new Map([
      [KEV_SOURCE_URL, () => new Response(feed, { status })],
    ]), visited),
    stdout: { write: (value: string) => { stdout += value; } }, stderr: { write: (value: string) => { errors += value; } },
    async runUnifiedLookup(_target: unknown, options?: Parameters<typeof runUnifiedLookup>[1]) {
      assert.deepEqual(options?.sourceEditions?.kev?.identifiers, [CVE_ONE, CVE_TWO]);
      inspected++;
      return { rdap: { parsed: {} }, whois: {}, availability: { applicable: true, state: 'registered' },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } } };
    },
  };
  const sync = ['sources', 'sync', 'kev', path];
  assert.equal(await runCli(sync, deps), 0, errors);
  const accepted = (await readSourceCache(await readFile(path, 'utf8'), now)).cache.current;
  assert.ok(accepted && accepted.digest !== first.digest);
  assert.ok(stdout.includes(accepted.digest));
  assert.equal(await runCli(sync, deps), 0);
  assert.deepEqual(visited, [KEV_SOURCE_URL], 'The same cache serialises publisher attempts.');
  now = new Date('2026-11-16T09:07:00.000Z');
  feed = kev(16, CVE_ONE); // A later publisher edition with a removal must not replace accepted bytes.
  assert.equal(await runCli(sync, deps), 4);
  assert.match(errors, /publisher removals/u);
  now = new Date('2026-11-16T09:14:00.000Z');
  status = 503;
  assert.equal(await runCli(sync, deps), 4);
  assert.equal(await runCli(sync, deps), 0, 'Publisher errors still reserve the scheduled slot.');
  assert.equal(visited.length, 3);
  const current = await readFile(path, 'utf8');
  assert.deepEqual((await readSourceCache(current, now)).cache.current, accepted);
  stdout = '';
  assert.equal(await runCli(['lookup', TARGET, '--deep', '--json', '--source-cache', path], deps), 0, errors);
  assert.doesNotThrow(() => JSON.parse(stdout));
  assert.equal(inspected, 1);
  assert.equal(await runCli(['lookup', 'AS64496', '--deep', '--source-cache', path], deps), 2);
  assert.equal(await runCli(['lookup', TARGET, '--plan', '--deep', '--source-cache', path], deps), 2);
  assert.equal(await runCli(['sources', 'sync', 'registrar', path], deps), 2);
  assert.equal(await readFile(path, 'utf8'), current);
  const damaged = current.replace(accepted.digest, first.digest);
  assert.notEqual(damaged, current);
  await writeFile(path, damaged);
  assert.equal(await runCli(sync, deps), 2);
  assert.equal(await runCli(['lookup', TARGET, '--deep', '--source-cache', path], deps), 2);
  assert.equal(await readFile(path, 'utf8'), damaged);
  assert.equal(inspected, 1);
  assert.equal(visited.length, 3);
});

test('CLI stages a range candidate consumable by the existing exact-digest reader without activating it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'source-stage-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'ranges.json');
  const visited: string[] = [];
  const publisher = { cloudRelease: 20261114, edge: '192.0.2.0/24' };
  const fetcher = infrastructurePublisher(visited, publisher);
  const original = await buildCommonInfrastructureSnapshot(DEFAULT_UPSTREAM_COMMIT, {
    now: () => NOW, fetchImpl: async (url, init) => (await fetcher(url, init, { maxRedirects: 0 })).response,
  });
  await writeFile(path, (await prepareRetainedSourceData('infrastructure', original, NOW)).text);
  publisher.cloudRelease = 20261115;
  visited.length = 0;
  let output = '';
  let errors = '';
  const deps = { now: () => NOW.toISOString(), sourcePublisherFetch: fetcher,
    stdout: { write: (value: string) => { output += value; } }, stderr: { write: (value: string) => { errors += value; } } };
  assert.equal(await runCli(['sources', 'sync', 'infrastructure', path], deps), 0, errors);
  assert.equal(visited.length, 5);
  const text = await readFile(path, 'utf8');
  const digest = await digestSourceEdition(text);
  assert.ok(output.includes(digest));
  const admitted = await admitRetainedSourceData({ text, digest }, 'infrastructure', NOW);
  assert.equal(admitted.current, true);
  assert.equal(await runCli(['lookup', TARGET, '--deep', '--source-cache', path], deps), 2);
  assert.equal(visited.length, 5);
});

test('the authenticated hosted handler uses editions only on opted-in production Deep domain lookups', async (t) => {
  t.mock.method(Date, 'now', () => NOW.getTime());
  const previous = { SITE_PASSWORD: process.env.SITE_PASSWORD, SESSION_SECRET: process.env.SESSION_SECRET };
  process.env.SITE_PASSWORD = 'test-only-secret';
  process.env.SESSION_SECRET = 'test-only-session-signing-secret';
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  } });
  const source = blobs();
  const staged = await edition(ssl(15, SECOND));
  source.seed('state/kev', active(await kevEdition(kev(15, CVE_ONE))));
  source.seed('state/sslbl', active(staged));
  const sourceReader = createRetainedLookupSourceReader(() => source.store, () => NOW.getTime());
  const modes: boolean[] = [];
  const handler = createLookupHandler({
    sourceEditionsEnabled: '1', readSourceEditions: sourceReader, createLookupHttpResponse,
    runUnifiedLookup: (target, options) => {
      assert.ok(!Object.hasOwn(options?.sourceEditions ?? {}, 'sslbl'));
      modes.push(Boolean(options?.sourceEditions?.kev));
      return runUnifiedLookup(target, {
        ...options, sslblNow: '2027-02-10T00:00:00.000Z',
        fetchRdapRecord: async () => null,
        buildWhoisChain: async () => [],
        checkDomainAvailability: async () => ({ applicable: true, state: 'registered', tls: CERTIFICATE }) as never,
        collectObservedNetworkContext: async () => null as never,
      });
    },
  });
  const cookie = buildSessionCookie(createSessionToken(), { secure: true }).split(';')[0]!;
  const request = (query: string, authenticated = true) => new Request(`https://console.example/api/lookup?q=${query}`, { headers: {
    host: 'console.example', 'sec-fetch-site': 'same-origin', ...(authenticated ? { cookie } : {}),
  } });
  assert.equal((await handler(request(TARGET, false), PROD)).status, 401);
  for (const [query, ctx] of [[`${TARGET}&fast=1`, PROD], [`${TARGET}&compact=1`, PROD], [TARGET, PREVIEW]] as const) {
    assert.equal((await handler(request(query), ctx)).status, 200);
  }
  assert.equal(source.reads.length, 0);
  const response = await handler(request(TARGET), PROD);
  assert.equal(response.status, 200);
  const comparison = (await response.json()).sslbl;
  assert.equal(comparison.status, 'stale');
  assert.equal(comparison.verdict, 'inconclusive');
  assert.equal(comparison.complete, false);
  assert.ok(!source.reads.includes('state/sslbl'));
  assert.deepEqual(modes, [false, false, false, true]);
});

test('a certificate edition batch keeps selected order, admits each edition once and hides identifiers by default', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'certificate-batch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const THIRD = 'c'.repeat(40), FOURTH = 'd'.repeat(40);
  const current = await edition(ssl(15, FIRST, SECOND)), old = await edition(ssl(14, FIRST, THIRD));
  const cache = join(dir, 'previous.json'), newerCache = join(dir, 'newer.json'), selected = join(dir, 'edition.json');
  await writeFile(cache, writeSourceCache({ source: 'sslbl', current: old, lastAttemptAt: NOW.toISOString() }));
  await writeFile(newerCache, writeSourceCache({ source: 'sslbl', current, lastAttemptAt: NOW.toISOString() }));
  await writeFile(selected, current.text);
  const observedAt = '2026-11-13T18:00:00.000Z';
  const lookup = (host: string, certificate: object, mode: 'deep' | 'fast' = 'deep') => serializeCliLookupDocument(buildCliLookupDocument(host, classifyQuery(host), {
    availability: { domain: TARGET, observationHostname: host, state: 'registered', tls: { status: 'success', observedAt, sniHost: host, certificate } },
    rdap: { parsed: {} }, whois: {}, diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
  }, observedAt, mode));
  const files: Record<string, string> = {
    'newly.json': lookup('newly.example.test', { fingerprintSha1: SECOND }),
    'unchanged.json': lookup('kept.example.test', { fingerprintSha1: FIRST }),
    'removed.json': lookup('removed.example.test', { fingerprintSha1: THIRD }),
    'absent.json': lookup('absent.example.test', { fingerprintSha1: FOURTH }),
    'spki-only.json': lookup('spki.example.test', { fingerprintSha256: SECOND.padEnd(64, 'b') }),
    'fast.json': lookup('fast.example.test', { fingerprintSha1: SECOND }, 'fast'),
  };
  const run = async (args: string[], clock = NOW) => {
    let stdout = '', stderr = '';
    const code = await runCli(['certificate-editions', ...args], { readDiffInput: (source: string) => files[source] ?? assert.fail(`unexpected ${source}`), now: () => clock.toISOString(),
      runUnifiedLookup: () => assert.fail('Offline review must not collect'), sourcePublisherFetch: () => assert.fail('Offline review must not refresh'),
      stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } } });
    return { code, stdout, stderr };
  };
  const names = Object.keys(files), editions = ['--source-edition', selected, '--source-digest', current.digest, '--previous', cache];
  const result = await run([...names, ...editions, '--json']);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual([report.schema, report.version, report.chronology, report.identifiers], ['whoisleuth.cli.certificate-edition-batch-review', 1, 'publisher_order', 'omitted']);
  assert.deepEqual([report.current.editionDigest, report.previous.editionDigest], [current.digest, old.digest]);
  assert.deepEqual(report.observations.map((item: { position: number; change: string }) => [item.position, item.change]),
    [[1, 'newly_listed'], [2, 'unchanged'], [3, 'no_longer_listed'], [4, 'unchanged'], [5, 'unassessed'], [6, 'unassessed']]);
  assert.deepEqual(report.observations[4].reasons, ['no_exact_leaf_fingerprint']);
  assert.deepEqual(report.observations[5].reasons, ['not_private_deep_domain_lookup']);
  assert.deepEqual(report.counts, { newlyListed: 1, noLongerListed: 1, unchanged: 2, unassessed: 2 });
  assert.equal(report.observations[0].observedAt, observedAt);
  // Hostnames, leaf fingerprints and paths stay out of default output.
  for (const value of [result.stdout, (await run([...names, ...editions])).stdout]) {
    assert.doesNotMatch(value, /example\.test|aaaaaaaaaa|bbbbbbbbbb|cccccccccc|dddddddddd|previous\.json|edition\.json/u);
  }
  const text = (await run([...names, ...editions])).stdout;
  assert.match(text, /Newly listed 1 · no longer listed 1 · unchanged 2 · unassessed 2/u);
  assert.match(text, /Observation 5: unassessed · .*unassessed because no exact retained leaf SHA-1/u);
  const identified = JSON.parse((await run([...names, ...editions, '--include-identifiers', '--json'])).stdout);
  assert.equal(identified.identifiers, 'included');
  assert.deepEqual([identified.observations[0].observationHostname, identified.observations[0].fingerprintSha1], ['newly.example.test', SECOND]);
  // Reversed or equal publications and expired editions are unassessed, never a membership change.
  const reversed = JSON.parse((await run([...names.slice(0, 3), '--source-cache', cache, '--previous', newerCache, '--json'])).stdout);
  assert.equal(reversed.chronology, 'reversed');
  assert.ok(reversed.observations.every((item: { change: string; reasons: string[] }) => item.change === 'unassessed' && item.reasons.includes('editions_not_in_publisher_order')));
  assert.equal(JSON.parse((await run(['newly.json', '--source-cache', cache, '--previous', cache, '--json'])).stdout).chronology, 'same_publication');
  const expired = JSON.parse((await run(['newly.json', ...editions, '--json'], new Date('2027-02-01T00:00:00Z'))).stdout);
  assert.equal(expired.observations[0].change, 'unassessed');
  assert.ok(expired.observations[0].reasons.includes('edition_not_current'));
  // Bounded, explicit selection: distinct files, both editions, no stdin, and the single-file view stays separate.
  for (const args of [['newly.json', 'newly.json', ...editions], ['newly.json', '--source-edition', selected, '--source-digest', current.digest],
    ['newly.json', '--previous', cache], [...Array.from({ length: 13 }, (_, index) => `extra-${index}.json`), ...editions], ['-', ...editions]]) {
    assert.equal((await run(args)).code, 2, args.join(' '));
  }
  assert.notEqual((await run(['newly.json', '--source-edition', selected, '--source-digest', old.digest, '--previous', cache])).code, 0);
  assert.equal(await readFile(selected, 'utf8'), current.text);
});

test('a certificate edition batch needs a coherent measured TLS time and keeps read failures path-free', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'certificate-batch-time-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const current = await edition(ssl(15, FIRST, SECOND)), old = await edition(ssl(14, FIRST));
  const cache = join(dir, 'previous.json'), selected = join(dir, 'edition.json');
  await writeFile(cache, writeSourceCache({ source: 'sslbl', current: old, lastAttemptAt: NOW.toISOString() }));
  await writeFile(selected, current.text);
  const savedAt = '2026-11-13T18:00:00.000Z';
  const lookup = (tlsObservedAt: string | null) => serializeCliLookupDocument(buildCliLookupDocument('portal.example.test', classifyQuery('portal.example.test'), {
    availability: { domain: TARGET, observationHostname: 'portal.example.test', state: 'registered',
      tls: { status: 'success', ...(tlsObservedAt ? { observedAt: tlsObservedAt } : {}), sniHost: 'portal.example.test', certificate: { fingerprintSha1: SECOND } } },
    rdap: { parsed: {} }, whois: {}, diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
  }, savedAt, 'deep'));
  const files: Record<string, string> = { 'coherent.json': lookup('2026-11-13T17:00:00.000Z'), 'undated.json': lookup(null), 'after-save.json': lookup('2026-11-14T00:00:00.000Z') };
  const editions = ['--source-edition', selected, '--source-digest', current.digest, '--previous', cache];
  let stdout = '', stderr = '';
  const run = async (args: string[], readDiffInput?: (source: string) => string) => {
    stdout = ''; stderr = '';
    return runCli(['certificate-editions', ...args], { ...(readDiffInput ? { readDiffInput } : {}), now: () => NOW.toISOString(),
      runUnifiedLookup: () => assert.fail('Offline review must not collect'), sourcePublisherFetch: () => assert.fail('Offline review must not refresh'),
      stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } } });
  };
  assert.equal(await run([...Object.keys(files), ...editions, '--json'], (source) => files[source]!), 0, stderr);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.observations.map((item: { change: string; reasons: string[]; observedAt: string | null }) => [item.change, item.reasons, item.observedAt]), [
    ['newly_listed', [], '2026-11-13T17:00:00.000Z'],
    ['unassessed', ['tls_observation_time_unavailable'], null],
    ['unassessed', ['tls_observation_time_incoherent'], null],
  ]);
  // The historical single-file view still reviews an undated leaf as before.
  stdout = '';
  assert.equal(await runCli(['view', 'undated.json', '--json', ...editions], { readDiffInput: () => files['undated.json']!, now: () => NOW.toISOString(),
    stdout: { write: text => { stdout += text; } }, stderr: { write: () => {} } }), 0);
  assert.equal(JSON.parse(stdout).change, 'newly_listed_between_editions');

  // A clock withheld at capture is not a legacy file without a measured time.
  stdout = '';
  assert.equal(await runCli(['view', 'after-save.json', '--json', ...editions], { readDiffInput: () => files['after-save.json']!, now: () => NOW.toISOString(),
    stdout: { write: text => { stdout += text; } }, stderr: { write: () => {} } }), 0);
  assert.equal(JSON.parse(stdout).change, 'not_comparable');

  // Real missing files at each slot: the usage-error class is kept and no path or operating-system text is shown.
  const missingLookup = join(dir, 'synthetic-missing-lookup.json'), missingEdition = join(dir, 'synthetic-missing-edition.json');
  await writeFile(join(dir, 'coherent.json'), files['coherent.json']!);
  for (const [args, slot] of [
    [[missingLookup, ...editions], /^Usage error: Saved Lookup 1 could not be read: it was not found\. Next: Run "whoisleuth certificate-editions --help"\.$/mu],
    [[join(dir, 'coherent.json'), missingLookup, ...editions], /Saved Lookup 2 could not be read: it was not found\./u],
    [[join(dir, 'coherent.json'), '--source-cache', missingEdition, '--previous', cache], /The selected SSLBL edition could not be used: it was not found\./u],
    [[join(dir, 'coherent.json'), '--source-edition', selected, '--source-digest', current.digest, '--previous', missingEdition], /The earlier SSLBL cache could not be used: it was not found\./u],
    [[join(dir, 'coherent.json'), '--source-edition', selected, '--source-digest', old.digest, '--previous', cache], /The selected SSLBL edition could not be used: it could not be read or verified\./u],
  ] as const) {
    for (const extra of [[], ['--json', '--include-identifiers']]) {
      assert.equal(await run([...args, ...extra]), 2, `${stderr}`);
      assert.match(stderr, slot);
      assert.doesNotMatch(`${stdout}${stderr}`, /synthetic-missing|ENOENT|no such file|\/private\/|\/tmp\/|\/var\/folders/u);
    }
  }
});
