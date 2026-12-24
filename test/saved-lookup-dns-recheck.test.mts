// A private saved CLI Lookup selected for the browser DNS recheck is admitted by
// the same validator as the CLI and yields only the shared DNS change projection.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { serialize } from 'node:v8';
import { runCli, type CliDependencies } from '../cli/runner.mts';
import { readCliLookupReviewInput } from '../cli/lookup-evidence-format.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { decodeBoundedUtf8 } from '../packages/analysis/bounded-text.mts';
import { MAX_CLI_LOOKUP_BYTES } from '../packages/contracts/cli-lookup.mts';
import { LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES } from '../packages/contracts/lookup-evidence.mts';
import { compareDnsChangeRechecks, earlierRecheckObservation } from '../packages/investigation/dns-change-recheck-comparison.mts';
import { projectSavedLookupDnsChangeObservation, readDnsChangePlan, verifyDnsChange, type DnsChangeObservation } from '../packages/investigation/dns-change-verification.mts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { dnsChangeGaps, NEW_NS, OLD_NS, RECHECK_AT } from './dns-change-verification-fixture.mts';

const DOMAIN = 'example.test';
const EARLY = '2026-08-20T12:00:00.000Z';
const LABELS = /^(?:Saved lookup input|Selected Lookup file|Later Lookup evidence)\b/u;
const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const historical = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

type Outcome = Readonly<{ observation: unknown } | { error: string }>;

/** The CLI's own selection and projection, as `review-evidence --against-lookup` applies them to a named file. */
async function cliRead(bytes: Uint8Array<ArrayBuffer>): Promise<Outcome> {
  try {
    const raw = decodeBoundedUtf8(bytes, 'Later Lookup evidence');
    const selection = readCliLookupReviewInput(raw);
    const observation = selection.kind === 'saved_lookup'
      ? projectSavedLookupDnsChangeObservation(selection.document)
      : (await parseLookupEvidenceReplay(raw, { includeDnsChangeObservation: true })).dnsChangeObservation ?? null;
    return { observation };
  } catch (error) {
    return { error: (error as Error).message.replace(LABELS, '<file>') };
  }
}

/** The browser worker operation for the DNS recheck picker. */
async function workerRead(bytes: Uint8Array<ArrayBuffer>): Promise<Outcome> {
  const response = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([bytes]) });
  if (response.kind === 'error') return { error: response.detail.replace(LABELS, '<file>') };
  assert.equal(response.kind, 'dns_change');
  // Only the DNS change projection leaves the worker.
  assert.deepEqual(Object.keys(response.result), ['observation']);
  return { observation: response.result.observation };
}

/** The worker returns the CLI projection narrowed to the fields an earlier recheck is compared on. */
const narrowed = (outcome: Outcome): Outcome => 'observation' in outcome && outcome.observation
  ? { observation: earlierRecheckObservation(outcome.observation as DnsChangeObservation) } : outcome;

async function parity(bytes: Uint8Array<ArrayBuffer>, message: string) {
  const [cli, worker] = [await cliRead(bytes), await workerRead(bytes)];
  assert.deepEqual(worker, narrowed(cli), message);
  return worker;
}

type Attempt = Readonly<{ address: string; state: string; nameservers: readonly string[] }>;

/** A real Deep Lookup writer output whose direct samples, resolver and registry share one observation time. */
function deepLookup(observedAt: string, attempts: readonly Attempt[], options: Readonly<{ authorities?: readonly unknown[]; registryNs?: readonly string[]; mx?: string }> = {}) {
  const { later, unsampled } = dnsChangeGaps(DOMAIN);
  const planned = [NEW_NS, unsampled];
  const mx = options.mx ? { records: { ns: planned, mx: [{ priority: 10, exchange: options.mx }] }, hasMx: true, mxHosts: [options.mx],
    diagnostics: { ...later.dns.diagnostics, mx: { status: 'success', detail: 'records', truncated: false, discarded: 0 } } } : {};
  const dns = { ...later.dns, observedAt, records: { ns: planned }, ...mx,
    delegation: { ...later.dns.delegation, observedAt,
      authorities: options.authorities ?? [{ nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts }] } };
  return serializeCliLookupDocument(buildCliLookupDocument(DOMAIN, classifyQuery(DOMAIN), {
    diagnostics: { ...later.diagnostics, rdap: { ...later.diagnostics.rdap, fetchedAt: observedAt } },
    rdap: { parsed: { ...later.rdap.parsed, nameservers: [...(options.registryNs ?? [OLD_NS])] } },
    availability: { domain: DOMAIN, observationHostname: DOMAIN, dns, applicable: true, state: 'registered', confidence: 'high' },
  }, observedAt, 'deep'));
}

function portableEvidence(observedAt: string, mxName?: string) {
  const { later, unsampled } = dnsChangeGaps(DOMAIN);
  const mx = mxName ? { records: { ns: [NEW_NS, unsampled], mx: [{ priority: 10, exchange: mxName }] }, hasMx: true, mxHosts: [mxName],
    diagnostics: { ...later.dns.diagnostics, mx: { status: 'success', detail: 'records', truncated: false, discarded: 0 } } } : {};
  return JSON.stringify(buildLookupEvidence({ query: DOMAIN, type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN,
    diagnostics: { ...later.diagnostics, rdap: { ...later.diagnostics.rdap, fetchedAt: observedAt } },
    rdap: { parsed: { ...later.rdap.parsed, nameservers: [OLD_NS] } },
    availability: { domain: DOMAIN, observationHostname: DOMAIN, dns: { ...later.dns, observedAt, records: { ns: [NEW_NS, unsampled] }, ...mx },
      applicable: true, state: 'registered', confidence: 'high' },
  } as unknown as Parameters<typeof buildLookupEvidence>[0], { generatedAt: RECHECK_AT }));
}

const withDocument = (raw: string, change: (document: Record<string, unknown>) => void) => {
  const document = JSON.parse(raw) as Record<string, unknown>;
  change(document);
  return JSON.stringify(document);
};

test('current and historical saved domain Lookups yield the same projection in the CLI and the worker', async () => {
  for (const name of ['cli-lookup-v1.json', 'cli-lookup-v2.json', 'cli-lookup-v3.json']) {
    const result = await parity(encode(historical(name)), name);
    assert.ok('observation' in result && result.observation, name);
  }
  const deep = await parity(encode(deepLookup(EARLY, [{ address: '192.0.2.8', state: 'unreachable', nameservers: [] }])), 'deep writer');
  assert.ok('observation' in deep);
  const observation = deep.observation as NonNullable<ReturnType<typeof projectSavedLookupDnsChangeObservation>>;
  assert.equal(observation.exportedAt, EARLY);
  assert.deepEqual(observation.authorities.map(([server, attempts]) => [server, attempts.map(item => [item.address, item.unreachable === true, item.observedAt])]),
    [[NEW_NS, [['192.0.2.8', true, EARLY]]]]);
  // A byte-order mark is accepted identically.
  await parity(encode(`﻿${historical('cli-lookup-v3.json')}`), 'byte-order mark');
});

test('a portable evidence file is read by its own reader in both runtimes and retains no direct samples', async () => {
  const result = await parity(encode(portableEvidence(EARLY)), 'portable');
  assert.ok('observation' in result && result.observation);
  const observation = result.observation as NonNullable<ReturnType<typeof projectSavedLookupDnsChangeObservation>>;
  assert.ok(observation.authorities.every(([, attempts]) => attempts.length === 0));
  // The portable file keeps its own 5 MB limit even though the picker accepts an 8 MiB saved Lookup.
  const padded = portableEvidence(EARLY).replace(/\}$/u, `${' '.repeat(LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES)}}`);
  assert.ok(padded.length < MAX_CLI_LOOKUP_BYTES);
  assert.deepEqual(await parity(encode(padded), 'oversized portable'), { error: 'Lookup evidence replay files are limited to 5 MB.' });
});

test('a limit on the whole registry answer leaves both registry sets incomplete, and an unrelated omission does not', async () => {
  for (const [part, gap, nameservers, ds] of [
    ['diagnostic', {}, true, true],
    ['diagnostic', { complete: false }, false, false], ['diagnostic', { truncated: true }, false, false],
    ['answer', { complete: false }, false, false], ['answer', { truncated: true }, false, false],
    ['parsed', { truncated: true }, false, false], ['parsed', { serverTruncated: true }, false, false],
    ['parsed', { nameserversTruncated: true }, false, true], ['parsed', { dsDataTruncated: true }, true, false],
    ['parsed', { nameserversTruncated: null, dsDataTruncated: null }, false, false],
    ['parsed', { entitiesTruncated: true, truncatedEntityRoles: ['technical'] }, true, true], ['parsed', { eventsTruncated: true }, true, true],
  ] as const) {
    const saved = withDocument(deepLookup(EARLY, []), ({ rdap, diagnostics }) => {
      const answer = rdap as { parsed: object };
      Object.assign({ diagnostic: (diagnostics as { rdap: object }).rdap, answer, parsed: answer.parsed }[part], gap);
    });
    const portable = JSON.stringify(buildLookupEvidence(JSON.parse(saved), { generatedAt: RECHECK_AT }));
    for (const [format, raw] of Object.entries({ saved, portable })) {
      const label = `${format} ${part} ${JSON.stringify(gap)}`;
      const result = await parity(encode(raw), label);
      assert.ok('observation' in result && result.observation, label);
      const { registryNs, registryDs } = result.observation as DnsChangeObservation;
      assert.deepEqual([registryNs.complete, registryDs.complete], [nameservers, ds], label);
    }
  }
});

test('a resolver query that contradicts its detail or was cut leaves only its own set incomplete', async () => {
  for (const [query, complete] of [[{}, true], [{ detail: 'records' }, true], [{ detail: 'timeout' }, false], [{ detail: 'name_not_found' }, false],
    [{ detail: 'records', complete: false }, false], [{ detail: 'records', truncated: true }, false], [{ detail: 'records', discarded: 1 }, false]] as const) {
    const name = JSON.stringify(query);
    const saved = withDocument(deepLookup(EARLY, [], { mx: 'mail.example.test' }), ({ availability }) => {
      const { diagnostics } = (availability as { dns: { diagnostics: { ns: object } } }).dns;
      diagnostics.ns = { status: 'success', truncated: false, discarded: 0, ...query };
    });
    const portable = JSON.stringify(buildLookupEvidence(JSON.parse(saved), { generatedAt: RECHECK_AT }));
    for (const [format, raw] of Object.entries({ saved, portable })) {
      await parity(encode(raw), `${format} ${name}`);
      const result = await cliRead(encode(raw));
      assert.ok('observation' in result && result.observation, `${format} ${name}`);
      const { recursiveNs, registryNs, mx } = result.observation as DnsChangeObservation;
      assert.deepEqual([recursiveNs.complete, recursiveNs.values?.length, registryNs.complete, mx.complete], [complete, 2, true, true], `${format} ${name}`);
    }
  }
});

test('malformed, duplicate, oversized, future and contradictory files are rejected as saved Lookups in both runtimes', async () => {
  const current = deepLookup(EARLY, [{ address: '192.0.2.8', state: 'success', nameservers: [NEW_NS] }]);
  const rejected: [string, Uint8Array<ArrayBuffer>, RegExp][] = [
    ['invalid UTF-8', new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]), /must contain valid UTF-8 text\.$/u],
    ['not JSON', encode('{"schema":'), /^<file> must be valid JSON\.$/u],
    ['duplicate key', encode(`{"mode":"fast",${current.slice(1)}`), /^<file> .*duplicate/iu],
    ['over the byte limit', encode(current.replace(/\}\s*$/u, `${' '.repeat(MAX_CLI_LOOKUP_BYTES)}}`)), new RegExp(`^<file> is limited to ${MAX_CLI_LOOKUP_BYTES} bytes\\.$`, 'u')],
    ['too deeply nested', encode(withDocument(current, document => { document.extra = JSON.parse(`${'['.repeat(60)}${']'.repeat(60)}`); })), /nesting limit|depth/iu],
    ['future version', encode(withDocument(current, document => { document.version = 4; })), /^<file> must use whoisleuth\.cli\.lookup version 1 or 2 or 3\.$/u],
    ['contradictory domain scope', encode(withDocument(current, document => { (document.availability as Record<string, unknown>).domain = 'other.test'; })), /^availability\.domain must identify the registrable domain\.$/u],
    ['contradictory observation scope', encode(withDocument(current, document => { (document.availability as Record<string, unknown>).observationHostname = 'sibling.other.test'; })), /^Saved Lookup observation scope does not match the classified query\.$/u],
    ['contradictory registrable domain', encode(withDocument(current, document => { document.registrableDomain = 'other.test'; })), /^query must identify the declared registrable domain\.$/u],
    ['IP literal declared as a domain', encode(withDocument(current, document => { Object.assign(document, { query: '192.0.2.10', inputHostname: '192.0.2.10', registrableDomain: '192.0.2.10' }); delete document.availability; })), /^query must identify the declared lookup type\.$/u],
    ['ASN declared as a domain', encode(withDocument(current, document => { Object.assign(document, { query: 'AS64496', inputHostname: 'as64496', registrableDomain: 'as64496' }); delete document.availability; })), /^query must identify the declared lookup type\.$/u],
  ];
  for (const [name, bytes, expected] of rejected) {
    const result = await parity(bytes, name);
    assert.ok('error' in result, name);
    assert.match(result.error, expected, name);
  }
});

test('the normalized saved Lookup keeps the CLI size limit in the worker', async () => {
  // A generation time without milliseconds is normalised to a longer canonical form after the size check of the file.
  const base = withDocument(deepLookup(EARLY, []), document => { document.generatedAt = '2026-08-20T12:00:00Z'; document.padding = []; });
  const pretty = (padding: string[]) => {
    const document = JSON.parse(base) as Record<string, unknown>;
    document.padding = padding;
    return `${JSON.stringify(document, null, 2)}\n`;
  };
  // Fill the pretty-printed document to two bytes under the limit, so only the canonical time pushes it over.
  const item = 'x'.repeat(1_000), one = Buffer.byteLength(pretty([item]));
  const perItem = Buffer.byteLength(pretty([item, item])) - one;
  const padding = Array.from({ length: Math.floor((MAX_CLI_LOOKUP_BYTES - 2 - one) / perItem) }, () => item);
  const shortfall = MAX_CLI_LOOKUP_BYTES - 2 - Buffer.byteLength(pretty(padding));
  padding.push('x'.repeat(shortfall - (perItem - item.length)));
  assert.equal(Buffer.byteLength(pretty(padding)), MAX_CLI_LOOKUP_BYTES - 2);
  const compact = JSON.stringify({ ...JSON.parse(base), padding });
  const result = await parity(encode(compact), 'normalised size');
  assert.deepEqual(result, { error: `<file> is limited to ${MAX_CLI_LOOKUP_BYTES} bytes.` });
  // The same size with the canonical time already in place is admitted, so only the normalisation crossed the limit.
  const canonical = JSON.stringify({ ...JSON.parse(base), generatedAt: '2026-08-20T12:00:00.000Z', padding: [...padding.slice(0, -1), padding.at(-1)!.slice(4)] });
  const admitted = await parity(encode(canonical), 'canonical size');
  assert.ok('observation' in admitted && admitted.observation);
});

test('a saved Lookup for another target class has no projection in either runtime', async () => {
  for (const version of [1, 2, 3]) {
    const bytes = encode(historical(`cli-lookup-asn-v${version}.json`));
    assert.deepEqual(await cliRead(bytes), { observation: null }, `CLI ASN v${version}`);
    // The browser has no IP or ASN parser, so it declines every other target class before classifying it.
    assert.deepEqual(await workerRead(bytes), { error: '<file> supports domain lookup documents only.' }, `worker ASN v${version}`);
  }
});

test('the CLI verification of a real-writer Deep Lookup matches the worker projection', async () => {
  const { plan: rehearsal, unsampled } = dnsChangeGaps(DOMAIN);
  const planned = [NEW_NS, unsampled];
  const saved = deepLookup(RECHECK_AT, [{ address: '192.0.2.8', state: 'success', nameservers: planned }]);
  const plan = JSON.stringify(rehearsal);
  let stdout = '', requests = 0;
  const dependencies: CliDependencies = {
    stdout: { write(chunk: string) { stdout += chunk; } }, now: () => RECHECK_AT,
    readArtifactInput: path => path === 'plan.json' ? plan : saved,
    runUnifiedLookup: async () => { requests++; throw new Error('Unexpected request'); },
  };
  await runCli(['review-evidence', 'plan.json', '--against-lookup', 'later.json', '--json'], dependencies);
  const worker = await workerRead(encode(saved));
  assert.ok('observation' in worker && worker.observation);
  assert.deepEqual(JSON.parse(stdout).result, verifyDnsChange(readDnsChangePlan(plan), worker.observation as NonNullable<ReturnType<typeof projectSavedLookupDnsChangeObservation>>));
  assert.equal(requests, 0);
});

test('saved direct samples pair only at the same nameserver and address, and never through an ambiguous identity', async () => {
  const { plan: rehearsal, unsampled, unreachableAddress } = dnsChangeGaps(DOMAIN);
  const plan = readDnsChangePlan(JSON.stringify(rehearsal));
  const planned = [NEW_NS, unsampled];
  const read = async (raw: string) => {
    const result = await workerRead(encode(raw));
    assert.ok('observation' in result && result.observation);
    return result.observation as NonNullable<ReturnType<typeof projectSavedLookupDnsChangeObservation>>;
  };
  const current = await read(deepLookup(RECHECK_AT, [
    { address: '192.0.2.8', state: 'success', nameservers: planned },
    { address: unreachableAddress, state: 'unreachable', nameservers: [] },
  ], { registryNs: planned }));
  const earlier = await read(deepLookup(EARLY, [
    { address: unreachableAddress, state: 'success', nameservers: planned },
    { address: '192.0.2.8', state: 'unreachable', nameservers: [] },
  ]));
  const result = compareDnsChangeRechecks(plan, earlier, current);
  assert.equal(result.directSamplesCompared, true);
  // Pairing ignores sample position: the same address is the same sample.
  assert.deepEqual(result.resolvedBlockers.filter(row => row.address).map(row => [row.address, row.earlier?.reason, row.earlier?.observedAt, row.observedAt]),
    [['192.0.2.8', 'unreachable', EARLY, RECHECK_AT]]);
  // An earlier match never rescues a current failure.
  assert.deepEqual(result.changedBlockers.filter(row => row.address).map(row => [row.address, row.reason, row.earlier?.state]),
    [[unreachableAddress, 'unreachable', 'matches']]);
  assert.deepEqual([result.earlier.gate.pass, result.later.gate.pass], [false, false]);

  // A different address is a new sample, and the earlier one was not rechecked.
  const moved = await read(deepLookup(RECHECK_AT, [{ address: '192.0.2.99', state: 'success', nameservers: planned }], { registryNs: planned }));
  const shifted = compareDnsChangeRechecks(plan, earlier, moved);
  assert.deepEqual(shifted.newlySampled.map(row => row.address), ['192.0.2.99']);
  assert.ok(shifted.notRechecked.some(row => row.address === '192.0.2.8'));
  assert.ok(![...shifted.resolvedBlockers, ...shifted.changedBlockers].some(row => row.address));

  // The same nameserver and address sampled twice in one file has no single identity and is never paired.
  const repeated = await read(deepLookup(EARLY, [
    { address: '192.0.2.8', state: 'success', nameservers: planned },
    { address: '192.0.2.8', state: 'unreachable', nameservers: [] },
  ]));
  const ambiguous = compareDnsChangeRechecks(plan, repeated, current);
  assert.equal(ambiguous.ambiguousSamples, 1);
  for (const list of [ambiguous.resolvedBlockers, ambiguous.changedBlockers, ambiguous.changedEvidence, ambiguous.newlySampled, ambiguous.unordered, ambiguous.notRechecked]) {
    assert.ok(!list.some(row => row.address === '192.0.2.8'));
  }
  // A nameserver listed twice has no attributable samples, so none of its rows pair.
  const listedTwice = await read(deepLookup(EARLY, [], { authorities: [
    { nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts: [{ address: '192.0.2.8', state: 'unreachable', nameservers: [] }] },
    { nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts: [{ address: '192.0.2.8', state: 'success', nameservers: planned }] },
  ] }));
  const unattributed = compareDnsChangeRechecks(plan, listedTwice, current);
  assert.equal(unattributed.directSamplesCompared, false);
  assert.ok(![...unattributed.resolvedBlockers, ...unattributed.changedBlockers].some(row => row.address));

  // A portable earlier file still reports that it retained no direct samples.
  const portable = compareDnsChangeRechecks(plan, await read(portableEvidence(EARLY)), current);
  assert.equal(portable.directSamplesCompared, false);
  assert.ok(![...portable.resolvedBlockers, ...portable.changedBlockers, ...portable.newlySampled].some(row => row.source.startsWith('Direct nameserver')));
});

test('an earlier file passes MX to the panel only when it is explicitly selected', async () => {
  const mxName = 'mx-earlier-only.example';
  const compared = ['authorities', 'domain', 'exportedAt', 'recursiveNs', 'registryDs', 'registryNs'];
  for (const [name, raw] of [
    ['saved Deep Lookup', deepLookup(EARLY, [{ address: '192.0.2.8', state: 'success', nameservers: [NEW_NS] }], { mx: mxName })],
    ['portable evidence', portableEvidence(EARLY, mxName)],
  ] as const) {
    // The CLI projection, which also serves the current Lookup's MX check, keeps the MX answer.
    const cli = await cliRead(encode(raw));
    assert.ok('observation' in cli && JSON.stringify((cli.observation as DnsChangeObservation).mx).includes(mxName), name);
    // The structured-clone bytes the worker posts carry no MX field or value.
    const response = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([encode(raw)]) });
    assert.equal(response.kind, 'dns_change', name);
    const posted = serialize(response);
    assert.equal(posted.includes(mxName), false, name);
    assert.equal(posted.includes('mx-'), false, name);
    const selected = await runLookupEvidenceReplayOperation({ kind: 'dns_change', file: new Blob([encode(raw)]), includeMx: true });
    assert.equal(selected.kind, 'dns_change');
    assert.deepEqual(selected.result.observation, cli.observation);
    const observation = (response as Extract<typeof response, { kind: 'dns_change' }>).result.observation!;
    assert.deepEqual(Object.keys(observation).sort(), compared, name);
  }
});
