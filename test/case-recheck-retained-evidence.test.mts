import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { buildLookupEvidence } from '../frontend/src/lib/analysis/evidence-export.ts';
import { buildLookupRouteAnalysis } from '../frontend/src/lib/analysis/lookup-route-analysis.ts';
import { createLookupViewModel, parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { buildLookupEvidenceReplayDiff } from '../lib/lookup-evidence-replay-diff.mts';
import { parseWhoisChain } from '../lib/whois.mts';
import { buildLookupReplayCheckpointFacts, checkpointPinInputs } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import {
  readRetainedRecheckFacts, retainedMonitorContext, retainedRecheckBaseline, retainedRecheckCandidate, retainedRecheckPrefill,
} from '../frontend/src/lib/analysis/case-recheck-retained-evidence.ts';
import type { CaseEvidencePin } from '../packages/cases/case-response-records.mts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { removeCaseAttachment, type CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import type { CaseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import type { WatchlistEntry } from '../packages/workspace/watchlist-history.mts';

const saved = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v1.json', import.meta.url), 'utf8'));
const BASELINE_AT = '2026-08-01T00:00:00.000Z';
const NOW = '2026-08-20T00:00:00.000Z';

/** A real browser-compatible Lookup evidence export, written by the existing writer. */
function evidence(fetchedAt: string | null, change: (lookup: typeof saved) => void = () => {}) {
  const lookup = structuredClone(saved);
  lookup.generatedAt = fetchedAt ?? BASELINE_AT;
  if (fetchedAt) lookup.diagnostics.rdap.fetchedAt = fetchedAt;
  change(lookup);
  const bytes = new TextEncoder().encode(`${JSON.stringify(buildLookupEvidence(lookup, { generatedAt: fetchedAt ?? BASELINE_AT, idnAnalysis: null }))}\n`);
  return { bytes, reference: { byteLength: bytes.byteLength, digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}` } };
}

async function baselinePin(field: string, change?: (pin: CaseEvidencePin) => CaseEvidencePin): Promise<CaseEvidencePin> {
  const replay = await parseLookupEvidenceReplay(evidence(BASELINE_AT).bytes, { includePublishedNameservers: true });
  const [input] = checkpointPinInputs(buildLookupReplayCheckpointFacts(replay), [field]);
  const pin = { ...input!, id: 'baseline', createdAt: BASELINE_AT } as CaseEvidencePin;
  return change ? change(pin) : pin;
}

const LATER_AT = '2026-08-10T00:00:00.000Z';
const FILE_AT = '2026-08-10T01:00:00.000Z';

function original(document: unknown) {
  const bytes = new TextEncoder().encode(`${JSON.stringify(document)}\n`);
  return { bytes, reference: { byteLength: bytes.byteLength, digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}` } };
}

/** One Lookup as a private saved file and as a portable export, both written an hour after its source times. */
function bothFormats(change: (lookup: typeof saved) => void = () => {}) {
  const lookup = structuredClone(saved);
  lookup.generatedAt = FILE_AT;
  lookup.diagnostics.rdap.fetchedAt = LATER_AT;
  change(lookup);
  return { saved: original(lookup), portable: original(buildLookupEvidence(lookup, { generatedAt: FILE_AT, idnAnalysis: null })) };
}

async function recheck(file: ReturnType<typeof original>, pin: CaseEvidencePin) {
  const read = await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference);
  assert.equal(read.state, 'facts');
  const candidate = retainedRecheckCandidate(question(), [pin], read, NOW);
  return { ...candidate, reason: candidate.reasons.join(' ') };
}

const question = (overrides: Partial<CaseRecheckAnswerContext> = {}): CaseRecheckAnswerContext => ({
  targetHostname: 'example.test', baselinePinId: 'baseline', conditions: 'The same registry source.',
  questionId: 'question', question: 'Have the published nameservers changed?', conditionsMatch: 'unknown', ...overrides,
});

describe('retained evidence for a Case recheck question', () => {
  test('a later complete observation of the same field, source and scope prefills the existing form without pinning', async () => {
    const pins = [await baselinePin('registration.nameservers')];
    const later = evidence('2026-08-10T00:00:00.000Z', (lookup) => { lookup.rdap.parsed.nameservers = ['ns2.example.test']; });
    const read = await readRetainedRecheckFacts(new Blob([later.bytes]), later.reference);
    assert.equal(read.state, 'facts');
    // Comparison conditions remain the analyst's separate confirmation.
    const candidate = retainedRecheckCandidate(question(), pins, read, NOW);
    assert.deepEqual([candidate.eligible, candidate.reasons], [true, []]);
    assert.deepEqual([candidate.fact?.field, candidate.fact?.source, candidate.fact?.observationHostname, candidate.fact?.observedAt, candidate.fact?.value],
      ['registration.nameservers', 'Registry RDAP', 'example.test', '2026-08-10T00:00:00.000Z', 'ns2.example.test']);
    const prefill = retainedRecheckPrefill(candidate.fact!, { fileName: 'later-evidence.json', digestSha256: later.reference.digestSha256 });
    assert.equal(prefill.effectObservedAt, '2026-08-10T00:00:00.000');
    assert.deepEqual([prefill.effectSource, prefill.effectSourceClass, prefill.effectCompleteness], ['Registry RDAP', 'analyst', 'complete']);
    assert.match(prefill.effectLimitations, /^From retained original later-evidence\.json \(SHA-256 [a-f0-9]{12}…\): .*not pinned to this Case\./u);
    assert.equal(pins.length, 1);
  });

  test('private originals cannot prefill a partial, clipped or unrelated nameserver publication', async () => {
    const pins = [await baselinePin('registration.nameservers')];
    const names = Array.from({ length: 21 }, (_, i) => `ns${i}.example.test`);
    const at = '2026-08-10T00:00:00.000Z';
    for (const gap of [{ domain: 'other.example' }, { nameserversTruncated: true }, { fieldsTruncated: ['nameservers'] },
      { nameservers: ['invalid host'] }, { nameservers: names }]) {
      const original = structuredClone(saved);
      original.generatedAt = at;
      original.diagnostics.rdap.fetchedAt = at;
      Object.assign(original.rdap.parsed, gap);
      const bytes = new TextEncoder().encode(JSON.stringify(original));
      const read = await readRetainedRecheckFacts(new Blob([bytes]), {
        byteLength: bytes.byteLength, digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      });
      assert.equal(read.state, 'facts');
      const candidate = retainedRecheckCandidate(question(), pins, read, NOW);
      assert.equal(candidate.eligible, false);
      const fact = read.facts.find(item => item.field === 'registration.nameservers');
      // Another domain's nameservers are withheld; an incomplete set for this domain stays visible as partial.
      assert.equal(fact?.completeness, gap.domain ? undefined : 'partial');
      if (gap.nameservers === names) assert.equal(fact?.truncated, true);
    }
  });

  test('a later export cannot make post-capture nameservers eligible for a recheck', async () => {
    const pins = [await baselinePin('registration.nameservers')];
    const file = evidence('2026-08-10T00:00:00.000Z', lookup => { lookup.generatedAt = BASELINE_AT; });
    const read = await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference);
    assert.equal(read.state, 'facts');
    assert.equal(read.facts.some(fact => fact.field === 'registration.nameservers'), false);
    const result = retainedRecheckCandidate(question(), pins, read, NOW);
    assert.equal(result.eligible, false);
    assert.equal(result.fact, null);
  });

  test('equal, older, missing and future times are not a later observation', async () => {
    const pins = [await baselinePin('registration.nameservers')];
    for (const [fetchedAt, pattern] of [
      [BASELINE_AT, /A later source observation is needed/u],
      ['2026-07-01T00:00:00.000Z', /A later source observation is needed/u],
      ['2026-09-01T00:00:00.000Z', /later than now/u],
    ] as const) {
      const file = evidence(fetchedAt);
      const candidate = retainedRecheckCandidate(question(), pins, await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference), NOW);
      assert.equal(candidate.eligible, false, fetchedAt);
      assert.match(candidate.reasons.join(' '), pattern, fetchedAt);
    }
    // Without a measured source time the export carries no dated fact; save or export time is never used instead.
    const undated = evidence(null);
    const missing = retainedRecheckCandidate(question(), pins, await readRetainedRecheckFacts(new Blob([undated.bytes]), undated.reference), NOW);
    assert.equal(missing.eligible, false);
    assert.match(missing.reasons.join(' '), /records Nameservers.*observation time could not be verified/u);
  });

  test('another host, a different source, partial evidence and unrelated fields stay ineligible', async () => {
    const later = evidence('2026-08-10T00:00:00.000Z');
    const read = await readRetainedRecheckFacts(new Blob([later.bytes]), later.reference);
    const pins = [await baselinePin('registration.nameservers')];
    const otherHost = retainedRecheckCandidate(question({ targetHostname: 'www.example.test' }), pins, read, NOW);
    assert.equal(otherHost.eligible, false);
    assert.match(otherHost.reasons.join(' '), /not scoped to this question/u);
    const whoisBaseline = [await baselinePin('registration.nameservers', (pin) => ({ ...pin, source: 'Registry WHOIS' }))];
    assert.match(retainedRecheckCandidate(question(), whoisBaseline, read, NOW).reasons.join(' '), /different fields or sources/u);
    const partial = evidence('2026-08-10T00:00:00.000Z', (lookup) => { lookup.diagnostics.rdap.status = 'partial'; });
    const partialCandidate = retainedRecheckCandidate(question(), pins, await readRetainedRecheckFacts(new Blob([partial.bytes]), partial.reference), NOW);
    assert.equal(partialCandidate.eligible, false);
    const unrelatedBaseline = [await baselinePin('registration.registrar', (pin) => ({ ...pin, field: 'registration.created', label: 'Created' }))];
    assert.match(retainedRecheckCandidate(question(), unrelatedBaseline, read, NOW).reasons.join(' '), /records no value for Created/u);
  });

  test('both formats separate an unusable registration value from one the original does not hold', async () => {
    const unverified = /records .*Registry RDAP observation time could not be verified/u;
    const incomplete = /does not establish a complete observation/u;
    const withoutRdap = (lookup: typeof saved) => { lookup.diagnostics.rdap = { status: 'error' }; lookup.rdap = { parsed: null }; };
    const cases: [name: string, change: (lookup: typeof saved) => void, saved: RegExp | null, portable?: RegExp][] = [
      ['dated', () => {}, null],
      ['missing time', (lookup) => { delete lookup.diagnostics.rdap.fetchedAt; }, unverified],
      ['rejected time', (lookup) => { lookup.diagnostics.rdap.fetchedAt = 'invalid'; }, unverified],
      ['time after the file', (lookup) => { lookup.diagnostics.rdap.fetchedAt = '2026-08-10T02:00:00.000Z'; }, /after the file was saved/u, unverified],
      ['partial source', (lookup) => { lookup.diagnostics.rdap.status = 'partial'; }, incomplete],
      ['undated value from another source', withoutRdap, /different source/u],
      ['undated value for another domain', (lookup) => {
        delete lookup.diagnostics.rdap.fetchedAt;
        Object.assign(lookup, { query: 'other.test', inputHostname: 'other.test', registrableDomain: 'other.test' });
        lookup.rdap.parsed.domain = lookup.whois.parsed.domainName = lookup.availability.domain = 'other.test';
      }, /different.*hostname/u],
      ['no value', (lookup) => {
        lookup.rdap.parsed = { domain: 'example.test' };
        lookup.whois.parsed = { domainName: 'example.test' };
      }, /records no value/u],
      ['no value or time', (lookup) => {
        delete lookup.diagnostics.rdap.fetchedAt;
        lookup.rdap.parsed = { domain: 'example.test' };
        lookup.whois.parsed = { domainName: 'example.test' };
      }, /records no value/u],
    ];
    for (const field of ['registration.registrar', 'registration.nameservers']) {
      const pin = await baselinePin(field);
      for (const [name, change, savedReason, portableReason = savedReason] of cases) {
        const files = bothFormats(change);
        for (const [format, reason] of [['saved', savedReason], ['portable', portableReason]] as const) {
          const result = await recheck(files[format], pin);
          assert.equal(result.eligible, reason === null, `${format} ${field}: ${name}`);
          if (!reason) continue;
          assert.match(result.reason, reason, `${format} ${field}: ${name}`);
          if (reason === unverified) assert.equal(result.fact, null);
        }
      }
    }
    // The WHOIS clock is judged for a WHOIS baseline.
    const whois = await baselinePin('registration.registrar', (pin) => ({ ...pin, source: 'WHOIS' }));
    for (const file of Object.values(bothFormats(withoutRdap))) {
      assert.match((await recheck(file, whois)).reason, /WHOIS observation time could not be verified/u);
    }
  });

  test('neither format prefills a registration value whose publication does not identify the domain', async () => {
    const dates = { events: [{ action: 'registration', date: '2020-01-01T00:00:00Z' }, { action: 'last changed', date: '2025-01-01T00:00:00Z' },
      { action: 'expiration', date: '2030-01-01T00:00:00Z' }], createdDateIso: '2020-01-01T00:00:00.000Z',
    updatedDateIso: '2025-01-01T00:00:00.000Z', expiryDateIso: '2030-01-01T00:00:00.000Z' };
    /** RDAP and WHOIS names; null means that source did not answer. */
    const named = (rdap: string | null | undefined, whois: string | null | undefined, at = LATER_AT, whoisAt = at) => bothFormats((lookup) => {
      Object.assign(lookup.rdap.parsed, dates, { domain: rdap });
      Object.assign(lookup.whois.parsed, dates, { domainName: whois });
      lookup.diagnostics.rdap.fetchedAt = at;
      lookup.diagnostics.whois.queriedAt = whoisAt;
      if (rdap === undefined) delete lookup.rdap.parsed.domain;
      if (whois === undefined) delete lookup.whois.parsed.domainName;
      if (rdap === null) { lookup.diagnostics.rdap = { status: 'error' }; lookup.rdap = { parsed: null }; }
      if (whois === null) { lookup.diagnostics.whois = { status: 'error' }; lookup.whois = { parsed: null }; }
    });
    const pinsFrom = async (file: ReturnType<typeof original>) => {
      const read = await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference);
      assert.ok(read.state === 'facts');
      return checkpointPinInputs(read.facts, read.facts.map((fact) => fact.field))
        .map((input) => ({ ...input, id: 'baseline', createdAt: BASELINE_AT }) as CaseEvidencePin);
    };
    const reasons = { saved: /publication.*does not identify/u, portable: /does not establish a complete observation|evidence export cannot recheck/u };
    for (const source of ['Registry RDAP', 'WHOIS']) {
      const only = (name: string | undefined, at?: string) => source === 'WHOIS' ? named(null, name, at) : named(name, null, at);
      const pins = await pinsFrom(only('example.test', BASELINE_AT).saved);
      assert.deepEqual(pins.map((pin) => [pin.field, pin.source]), ['registrar', 'statuses', 'created', 'updated', 'expires', 'nameservers']
        .map((field) => [`registration.${field}`, source]));
      for (const pin of pins) {
        for (const name of ['EXAMPLE.test.', 'other.test', undefined]) {
          for (const [format, file] of Object.entries(only(name)) as ['saved' | 'portable', ReturnType<typeof original>][]) {
            const result = await recheck(file, pin);
            const label = `${format} ${source} ${pin.field}: ${name}`;
            if (name === 'EXAMPLE.test.') {
              if (format === 'saved') assert.equal(result.eligible, true, label);
              continue;
            }
            assert.deepEqual([result.eligible, result.fact], [false, null], label);
            assert.match(result.reason, reasons[format], label);
          }
        }
      }
    }
    // With both sources present, only the one that identifies the domain can answer, under its own name and time.
    const RDAP_AT = '2026-08-09T00:00:00.000Z';
    const rdapPins = await pinsFrom(named('example.test', null, BASELINE_AT).saved);
    const whoisPins = await pinsFrom(named(null, 'example.test', BASELINE_AT).saved);
    for (const format of ['saved', 'portable'] as const) {
      for (const field of ['registration.registrar', 'registration.nameservers']) {
        const [rdapPin, whoisPin] = [rdapPins, whoisPins].map((pins) => pins.find((pin) => pin.field === field)!) as [CaseEvidencePin, CaseEvidencePin];
        for (const [rdap, whois, at, matching, other] of [['other.test', 'example.test', LATER_AT, whoisPin, rdapPin],
          [undefined, 'example.test', LATER_AT, whoisPin, rdapPin], ['example.test', 'other.test', RDAP_AT, rdapPin, whoisPin]] as const) {
          const file = named(rdap, whois, RDAP_AT, LATER_AT)[format];
          const answered = await recheck(file, matching);
          assert.deepEqual([answered.eligible, answered.fact?.source, answered.fact?.observedAt, answered.fact?.value],
            [true, matching.source, at, matching.value], `${format} ${field} ${rdap}: ${answered.reason}`);
          // The prefill says why RDAP was passed over, without repeating the name it published.
          const { effectLimitations } = retainedRecheckPrefill(answered.fact!, { fileName: 'later.json', digestSha256: file.reference.digestSha256 });
          assert.equal(/Registry RDAP publication does not identify the Lookup registration domain/u.test(effectLimitations), matching === whoisPin, `${format} ${field} ${rdap}`);
          assert.equal(effectLimitations.includes('other.test'), false);
          const credited = await recheck(file, other);
          assert.equal(credited.eligible, false);
          assert.notEqual(credited.fact?.source, other.source);
        }
        // RDAP that did not answer is not a publication for another domain.
        const failed = await recheck(named(null, 'example.test')[format], whoisPin);
        assert.equal(failed.eligible, true, failed.reason);
        assert.doesNotMatch(failed.fact!.limitations.join(' '), /does not identify/u);
        for (const whois of ['third.test', undefined]) {
          for (const pin of [rdapPin, whoisPin]) assert.equal((await recheck(named('other.test', whois)[format], pin)).eligible, false);
        }
      }
    }
  });

  test('direct Case evidence, a saved Lookup and an export agree on which registration values are complete', async () => {
    const RDAP = { registrar: 'RDAP Registrar', nameservers: 'ns.rdap.example' }, WHOIS = { registrar: 'WHOIS Registrar', nameservers: 'ns.whois.example' };
    type Expected = Readonly<{ registrar: string | null; nameservers: string | null }>;
    const none = { registrar: null, nameservers: null };
    const cases: [name: string, rdap: object, whois: object, expected: Expected, limits?: Readonly<{ diagnostic?: object; answer?: object }>][] = [
      ['both complete', {}, {}, RDAP],
      ['RDAP for another domain', { domain: 'other.test' }, {}, WHOIS],
      ['RDAP without a domain', { domain: null }, {}, WHOIS],
      ['truncated RDAP', { serverTruncated: true }, {}, none],
      ['registrar omitted from RDAP', { entitiesTruncated: true, truncatedEntityRoles: ['registrar'] }, {}, { ...RDAP, registrar: null }],
      ['nameservers omitted from RDAP', { nameserversTruncated: true }, {}, { ...RDAP, nameservers: null }],
      ['unrelated contact omitted from RDAP', { entitiesTruncated: true, truncatedEntityRoles: ['technical'] }, {}, RDAP],
      ['registrar omitted from the WHOIS that names the domain', { domain: 'other.test' }, { fieldsTruncated: ['registrar'] }, { ...WHOIS, registrar: null }],
      ['nameservers omitted from the WHOIS that names the domain', { domain: 'other.test' }, { fieldsTruncated: ['nameservers'] }, { ...WHOIS, nameservers: null }],
      ['neither names the domain', { domain: 'other.test' }, { domainName: 'third.test' }, none],
      ['partial RDAP', {}, {}, none, { diagnostic: { status: 'partial' } }],
      ['RDAP collection marked incomplete', {}, {}, none, { diagnostic: { complete: false } }],
      ['RDAP collection marked truncated', {}, {}, none, { diagnostic: { truncated: true } }],
      ['RDAP answer marked incomplete', {}, {}, none, { answer: { complete: false } }],
      ['RDAP answer marked truncated', {}, {}, none, { answer: { truncated: true } }],
    ];
    for (const [name, rdap, whois, expected, limits] of cases) {
      let captured = saved;
      const files = bothFormats((lookup) => {
        Object.assign(lookup.rdap, { fetchedAt: LATER_AT, upstreamStatus: 200 }, limits?.answer);
        Object.assign(lookup.rdap.parsed, { domain: 'example.test', registrar: { name: RDAP.registrar }, nameservers: [RDAP.nameservers] }, rdap);
        Object.assign(lookup.diagnostics.rdap, limits?.diagnostic);
        Object.assign(lookup.whois.parsed, { domainName: 'example.test', registrar: WHOIS.registrar, nameservers: [WHOIS.nameservers] }, whois);
        lookup.diagnostics.whois.queriedAt = LATER_AT;
        captured = JSON.parse(JSON.stringify(lookup));
      });
      const admitted = parseLookupHttpResponse(captured);
      assert.ok(admitted.ok, name);
      const direct = buildLookupRouteAnalysis({ now: NOW, result: admitted.value, lookupView: createLookupViewModel(admitted.value),
        profile: null, task: 'general', completedLookupDepth: 'deep' }).caseEvidence;
      assert.deepEqual({ registrar: direct.registrar, nameservers: direct.nameservers.join(', ') || null }, expected, `direct: ${name}`);
      const replayed = (await parseLookupEvidenceReplay(files.portable.bytes, { includeCasePageContext: true })).caseEvidence;
      const replayedNames = replayed?.nameservers as string[] | undefined;
      assert.deepEqual({ registrar: replayed?.registrar ?? null, nameservers: replayedNames?.join(', ') || null }, expected, `replay: ${name}`);
      for (const [format, file] of Object.entries(files)) {
        const read = await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference);
        assert.ok(read.state === 'facts');
        const complete = (field: string) => read.facts.find(fact => fact.field === field && fact.completeness === 'complete' && fact.truncated !== true)?.value ?? null;
        assert.deepEqual({ registrar: complete('registration.registrar'), nameservers: complete('registration.nameservers') }, expected, `${format}: ${name}`);
      }
    }
  });

  test('only a clipped registrar field limits the registrar from a WHOIS fallback', async () => {
    const LONG = 'x'.repeat(5_000);
    const capture = (at: string, rdap: object | null, registrar: string, { url = 'https://registrar.example', nameservers = 1 } = {}) => {
      const chain = [{ server: 'whois.iana.org', queriedAt: at, response: 'refer: whois.example' }, { server: 'whois.example', queriedAt: at,
        response: ['Domain Name: EXAMPLE.TEST', `Registrar: ${registrar}`, `Registrar URL: ${url}`,
          ...Array.from({ length: nameservers }, (_, index) => `Name Server: ns${index}.example.test`)].join('\n') }];
      const parsed = parseWhoisChain(chain, 'example.test');
      return { clipped: parsed.fieldsTruncated, files: bothFormats((lookup) => {
        lookup.rdap = rdap ? { fetchedAt: at, upstreamStatus: 200, parsed: rdap } : { parsed: null };
        lookup.whois = { queriedAt: at, chain, parsed };
        lookup.availability.source = 'whois';
        lookup.diagnostics.rdap = rdap ? { status: 'success', fetchedAt: at } : { status: 'error' };
        lookup.diagnostics.whois = { status: 'complete', queriedAt: at };
      }) };
    };
    for (const rdap of [null, { domain: 'other.test', registrar: { name: 'Other Registrar' } }]) {
      const before = capture(BASELINE_AT, rdap, 'First Registrar').files;
      const earlier = await readRetainedRecheckFacts(new Blob([before.saved.bytes]), before.saved.reference);
      assert.ok(earlier.state === 'facts');
      const [input] = checkpointPinInputs(earlier.facts, ['registration.registrar']);
      const pin = { ...input!, id: 'baseline', createdAt: BASELINE_AT } as CaseEvidencePin;
      for (const [field, complete, after] of [
        ['registrar', false, capture(LATER_AT, rdap, `Next Registrar ${LONG}`)],
        ['registrarUrl', true, capture(LATER_AT, rdap, 'Next Registrar', { url: `https://registrar.example/${LONG}` })],
        ['nameservers', true, capture(LATER_AT, rdap, 'Next Registrar', { nameservers: 400 })],
      ] as const) {
        assert.deepEqual(after.clipped, [field]);
        for (const [format, file] of Object.entries(after.files)) {
          const label = `${format} ${field} ${rdap ? 'other RDAP' : 'no RDAP'}`;
          const read = await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference);
          assert.ok(read.state === 'facts');
          const fact = read.facts.find(item => item.field === 'registration.registrar');
          assert.deepEqual([fact?.source, fact?.completeness], ['WHOIS', complete ? 'complete' : 'partial'], label);
          assert.match(String(fact?.value), /^Next Registrar/u);
          assert.equal((await recheck(file, pin)).eligible, complete, label);
        }
        const report = buildLookupEvidenceReplayDiff(await parseLookupEvidenceReplay(before.portable.bytes), await parseLookupEvidenceReplay(after.files.portable.bytes));
        assert.equal(report.rows.find(row => row.id === 'fact:registration.registrar')?.kind, complete ? 'observed_change' : 'collection_quality_difference', field);
      }
    }
  });

  test('a truncated registrar cannot answer or baseline a recheck, and stays visible as partial', async () => {
    const pin = await baselinePin('registration.registrar');
    for (const [gap, eligible] of [[{ serverTruncated: true }, false], [{ entitiesTruncated: true, truncatedEntityRoles: ['registrar'] }, false],
      [{ entitiesTruncated: true, truncatedEntityRoles: ['technical'] }, true], [{ eventsTruncated: true }, true]] as const) {
      const files = bothFormats((lookup) => { Object.assign(lookup.rdap.parsed, { registrar: { name: 'Changed Registrar' } }, gap); });
      for (const [format, file] of Object.entries(files)) {
        const label = `${format} ${JSON.stringify(gap)}`;
        const result = await recheck(file, pin);
        assert.equal(result.eligible, eligible, `${label}: ${result.reason}`);
        const read = await readRetainedRecheckFacts(new Blob([file.bytes]), file.reference);
        assert.ok(read.state === 'facts');
        const fact = read.facts.find(item => item.field === 'registration.registrar');
        assert.deepEqual([fact?.value, fact?.completeness], ['Changed Registrar', eligible ? 'complete' : 'partial'], label);
        const [input] = checkpointPinInputs(read.facts, ['registration.registrar']);
        const baseline = retainedRecheckBaseline(question(), [{ ...input!, id: 'baseline', createdAt: NOW } as CaseEvidencePin]);
        assert.equal(baseline.state, eligible ? 'ready' : 'unavailable', label);
      }
    }
  });

  test('a saved registration domain in another accepted spelling still answers for its canonical domain', async () => {
    for (const query of ['example.test', 'www.example.test']) {
      const spelled = (name?: string) => bothFormats((lookup) => {
        Object.assign(lookup, { query, inputHostname: query, isSubdomain: query !== 'example.test', registrableDomain: 'EXAMPLE.TEST.', whois: { parsed: null } });
        lookup.diagnostics.whois = { status: 'error' };
        if (name === undefined) delete lookup.rdap.parsed.domain; else lookup.rdap.parsed.domain = name;
      });
      for (const field of ['registration.registrar', 'registration.nameservers']) {
        const pin = await baselinePin(field);
        for (const [format, file] of Object.entries(spelled('example.test'))) {
          const result = await recheck(file, pin);
          assert.deepEqual([result.eligible, result.fact?.observationHostname], [true, 'example.test'], `${format} ${query} ${field}: ${result.reason}`);
        }
        for (const name of ['www.example.test', 'other.test', undefined]) {
          const result = await recheck(spelled(name).saved, pin);
          assert.deepEqual([result.eligible, result.fact], [false, null]);
          assert.match(result.reason, /publication.*does not identify/u);
        }
      }
    }
  });

  test('nameservers held only as the DNS fallback are not a registration observation', async () => {
    const pin = await baselinePin('registration.nameservers');
    for (const observedAt of [LATER_AT, null]) {
      const files = bothFormats((lookup) => {
        lookup.diagnostics.rdap = lookup.diagnostics.whois = { status: 'error' };
        lookup.rdap = { parsed: null };
        lookup.whois = { parsed: null };
        Object.assign(lookup.availability, { observationHostname: 'example.test', nameservers: ['ns1.example.test'],
          dns: { status: 'success', observedAt, records: { ns: ['ns1.example.test'] } } });
      });
      const portable = await recheck(files.portable, pin);
      assert.deepEqual([portable.eligible, portable.fact], [false, null]);
      assert.match(portable.reason, /different source/u);
      assert.match((await recheck(files.saved, pin)).reason, /records no value for Nameservers from Registry RDAP/u);
    }
  });

  test('a portable export names the fields it cannot recheck instead of denying the records', async () => {
    const at = (observedAt: string) => (lookup: typeof saved) => {
      lookup.diagnostics.rdap.fetchedAt = observedAt;
      lookup.rdap.parsed.events = [{ action: 'registration', date: '2020-01-01T00:00:00Z' },
        { action: 'expiration', date: '2030-01-01T00:00:00Z' }, { action: 'last changed', date: '2025-01-01T00:00:00Z' }];
      const answer = { status: 'success', detail: 'records' };
      Object.assign(lookup.availability, { observationHostname: 'example.test', mxHosts: ['mx.example.test'], hasSpf: true, hasDmarc: true,
        dns: { source: 'dns', status: 'success', observedAt, diagnostics: { a: answer, aaaa: answer, mx: answer }, records: { a: ['192.0.2.1'], aaaa: ['2001:db8::1'],
          ns: ['ns1.example.test'], mx: [{ priority: 10, exchange: 'mx.example.test' }], caa: [{ critical: 0, tag: 'issue', value: 'ca.example' }] } } });
    };
    const earlier = bothFormats(at(BASELINE_AT)).saved;
    const baseline = await readRetainedRecheckFacts(new Blob([earlier.bytes]), earlier.reference);
    assert.ok(baseline.state === 'facts');
    const inputs = checkpointPinInputs(baseline.facts, baseline.facts.map((fact) => fact.field));
    const later = bothFormats(at(LATER_AT));
    const refused: string[] = [];
    for (const input of inputs) {
      const pin = { ...input, id: 'baseline', createdAt: BASELINE_AT } as CaseEvidencePin;
      assert.equal((await recheck(later.saved, pin)).eligible, true, input.field!);
      const portable = await recheck(later.portable, pin);
      if (portable.eligible) continue;
      assert.match(portable.reason, /evidence export cannot recheck/u, input.field!);
      assert.equal(portable.fact, null);
      refused.push(input.field!);
    }
    assert.deepEqual(refused.sort(), ['dns.addresses', 'dns.caa', 'dns.dmarc', 'dns.mx', 'dns.nameservers', 'dns.spf',
      'registration.statuses', 'registration.updated']);
  });

  test('exact objects, unstructured baselines and unverified or unsupported originals are refused before comparison', async () => {
    const pins = [await baselinePin('registration.nameservers')];
    assert.match(String((retainedRecheckBaseline(question({ responseObject: { kind: 'url', identifier: 'https://example.test/sign-in' } as never }), pins) as { reason?: string }).reason), /exact object/u);
    assert.match(String((retainedRecheckBaseline(question(), [{ ...pins[0]!, category: 'page_identity' }]) as { reason?: string }).reason), /structured Registration or DNS baseline/u);
    assert.match(String((retainedRecheckBaseline(question(), [{ ...pins[0]!, observedAt: null }]) as { reason?: string }).reason), /no measured observation time/u);
    assert.match(String((retainedRecheckBaseline(question({ baselinePinId: 'missing' }), pins) as { reason?: string }).reason), /no retained baseline/u);
    const { observationHostname: _host, ...unscoped } = pins[0]!;
    assert.match(String((retainedRecheckBaseline(question(), [unscoped as CaseEvidencePin]) as { reason?: string }).reason), /not scoped to this question/u);
    assert.match(String((retainedRecheckBaseline(question({ targetHostname: 'www.example.test' }), pins) as { reason?: string }).reason), /not scoped to this question/u);
    assert.match(String((retainedRecheckBaseline(question(), [{ ...pins[0]!, completeness: 'partial' }]) as { reason?: string }).reason), /not a complete source observation/u);
    assert.match(String((retainedRecheckBaseline(question(), [{ ...pins[0]!, sourceState: 'failed' }]) as { reason?: string }).reason), /not a complete source observation/u);
    assert.equal(retainedRecheckBaseline(undefined, pins).state, 'unavailable');
    const later = evidence('2026-08-10T00:00:00.000Z');
    assert.equal((await readRetainedRecheckFacts(null, later.reference)).state, 'omitted');
    const unreadable = { size: later.reference.byteLength + 1, arrayBuffer: () => assert.fail('A mismatched size must be refused before reading bytes.') } as unknown as Blob;
    assert.equal((await readRetainedRecheckFacts(unreadable, later.reference)).state, 'unverified');
    const neverRead = { size: 9 * 1024 * 1024, arrayBuffer: () => assert.fail('An oversized reference must be refused before reading bytes.') } as unknown as Blob;
    assert.equal((await readRetainedRecheckFacts(neverRead, { ...later.reference, byteLength: 9 * 1024 * 1024 })).state, 'oversize');
    // A portable export keeps its own 5 MB limit even though a saved Lookup may be larger.
    const padded = new TextEncoder().encode(`${new TextDecoder().decode(later.bytes).trimEnd()}${' '.repeat(5 * 1024 * 1024)}\n`);
    assert.equal((await readRetainedRecheckFacts(new Blob([padded]), { byteLength: padded.byteLength, digestSha256: `sha256:${createHash('sha256').update(padded).digest('hex')}` })).state, 'oversize');
    assert.equal((await readRetainedRecheckFacts(new Blob([later.bytes]), { ...later.reference, digestSha256: `sha256:${'0'.repeat(64)}` })).state, 'unverified');
    assert.equal((await readRetainedRecheckFacts(new Blob([later.bytes]), { ...later.reference, byteLength: later.reference.byteLength + 1 })).state, 'unverified');
    assert.equal((await readRetainedRecheckFacts(new Blob([later.bytes]), { ...later.reference, byteLength: 9 * 1024 * 1024 })).state, 'oversize');
    const other = new TextEncoder().encode('{"not":"evidence"}');
    assert.equal((await readRetainedRecheckFacts(new Blob([other]), { byteLength: other.byteLength, digestSha256: `sha256:${createHash('sha256').update(other).digest('hex')}` })).state, 'unsupported');
    const refused = retainedRecheckCandidate(question(), pins, { state: 'unverified' }, NOW);
    assert.match(refused.reasons.join(' '), /do not match the Case reference/u);
    const fact = retainedRecheckCandidate(question(), pins, await readRetainedRecheckFacts(new Blob([later.bytes]), later.reference), NOW).fact!;
    assert.throws(() => retainedRecheckPrefill({ ...fact, completeness: 'partial' }, { fileName: 'x.json', digestSha256: later.reference.digestSha256 }), /complete, dated/u);
  });

  test('matching Monitor records are listed as bounded context only', () => {
    const entry = (domain: string, checkedAt: string | null): WatchlistEntry => ({ updatedAt: null, domainMetadata: [], baseline: [],
      results: [{ domain, scanDepth: 'fast', availability: 'registered', registrarName: 'Example Registrar', nameservers: ['ns3.example.test'], mutationTypes: [], riskModelVersion: null, riskScore: null }],
      history: [{ checkedAt, mode: 'fast', resultCount: 1, conclusiveCount: 1, changeCount: 0, omittedChanges: 0, changes: [] }] });
    const watchlists = Object.fromEntries([...Array.from({ length: 9 }, (_, index) => [`List ${index + 1}`, entry('example.test', '2026-08-15T00:00:00.000Z')]),
      ['Other', entry('other.example', '2026-08-15T00:00:00.000Z')]]);
    const context = retainedMonitorContext(watchlists, 'example.test', 'registration.nameservers');
    assert.equal(context.rows.length, 8);
    assert.equal(context.omitted, 1);
    assert.deepEqual(context.rows[0], { watchlist: 'List 1', value: 'ns3.example.test', latestWatchlistCheck: '2026-08-15T00:00:00.000Z' });
    assert.deepEqual(retainedMonitorContext(watchlists, 'example.test', 'dns.a'), { rows: [], omitted: 0 });
  });

  test('a genuine private saved Lookup is read by its existing reader for Registration and DNS facts', async () => {
    // Real private saved Lookups, written in the saved-Lookup format and admitted by its domain reader.
    // Fixed clocks: each file is saved one hour after its source observation unless a test says otherwise.
    const savedOriginal = (fetchedAt: string, dns?: Record<string, unknown>, generatedAt = new Date(Date.parse(fetchedAt) + 3_600_000).toISOString()) => {
      const lookup = structuredClone(saved);
      lookup.generatedAt = generatedAt;
      lookup.diagnostics.rdap.fetchedAt = fetchedAt;
      if (dns) lookup.availability = { ...lookup.availability, observationHostname: 'example.test', dns };
      const bytes = new TextEncoder().encode(`${JSON.stringify(lookup)}\n`);
      return { bytes, reference: { byteLength: bytes.byteLength, digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}` } };
    };
    const registrationPins = [await baselinePin('registration.nameservers')];
    const later = savedOriginal('2026-08-10T00:00:00.000Z');
    const read = await readRetainedRecheckFacts(new Blob([later.bytes]), later.reference);
    assert.equal(read.state, 'facts');
    assert.ok(read.state === 'facts' && read.facts.every((fact) => ['registration', 'dns'].includes(fact.category) && fact.observationHostname && fact.observedAt));
    const registration = retainedRecheckCandidate(question(), registrationPins, read, NOW);
    assert.deepEqual([registration.eligible, registration.fact?.source, registration.fact?.observedAt], [true, 'Registry RDAP', '2026-08-10T00:00:00.000Z']);
    // A source time after the saved file's own time is not eligible, and the save time is never used instead.
    const afterSave = savedOriginal('2026-08-10T00:00:00.000Z', undefined, '2026-08-09T23:00:00.000Z');
    const afterRead = await readRetainedRecheckFacts(new Blob([afterSave.bytes]), afterSave.reference);
    const afterCandidate = retainedRecheckCandidate(question(), registrationPins, afterRead, NOW);
    assert.equal(afterCandidate.eligible, false);
    assert.match(afterCandidate.reasons.join(' '), /dated after the file was saved/u);
    assert.ok(afterRead.state === 'facts' && afterRead.facts.every((fact) => fact.observedAt !== '2026-08-09T23:00:00.000Z'));
    // A source observed exactly when the file was saved remains valid.
    const atSave = savedOriginal('2026-08-10T00:00:00.000Z', undefined, '2026-08-10T00:00:00.000Z');
    assert.equal(retainedRecheckCandidate(question(), registrationPins, await readRetainedRecheckFacts(new Blob([atSave.bytes]), atSave.reference), NOW).eligible, true);

    // One eligible DNS fact: the same DNS source and exact hostname, complete and later.
    const dns = (observedAt?: string | null, status = 'success') => ({ status, observedAt, records: { ns: ['ns1.example.test'] } });
    const earlier = savedOriginal(BASELINE_AT, dns(BASELINE_AT));
    const earlierRead = await readRetainedRecheckFacts(new Blob([earlier.bytes]), earlier.reference);
    assert.equal(earlierRead.state, 'facts');
    const dnsFact = earlierRead.state === 'facts' ? earlierRead.facts.find((fact) => fact.field === 'dns.nameservers') : undefined;
    const [dnsInput] = checkpointPinInputs([dnsFact!], ['dns.nameservers']);
    const dnsPins = [{ ...dnsInput!, id: 'baseline', createdAt: BASELINE_AT } as CaseEvidencePin];
    const savedAt = '2026-08-10T00:00:00.000Z';
    const checkDns = async (answer: Record<string, unknown>, context = question({ question: 'Has the DNS answer changed?' })) => {
      const original = savedOriginal(savedAt, answer, savedAt);
      const read = await readRetainedRecheckFacts(new Blob([original.bytes]), original.reference);
      return retainedRecheckCandidate(context, dnsPins, read, NOW);
    };
    const observedAt = '2026-08-09T23:59:59.000Z';
    const dnsCandidate = await checkDns(dns(observedAt));
    assert.deepEqual([dnsCandidate.eligible, dnsCandidate.fact?.field, dnsCandidate.fact?.source, dnsCandidate.fact?.observationHostname], [true, 'dns.nameservers', 'DNS', 'example.test']);
    assert.equal(dnsCandidate.fact?.observedAt, observedAt);
    assert.equal((await checkDns(dns(savedAt))).eligible, true);
    for (const at of ['2026-08-10T00:00:01.000Z', 'invalid', null, undefined]) {
      const rejected = await checkDns(dns(at));
      assert.equal(rejected.eligible, false);
      assert.equal(rejected.fact, null);
      assert.match(rejected.reasons.join(' '), /observation time.*could not be verified/u);

      const absent = await checkDns({ ...dns(at), records: { a: ['192.0.2.1'] } });
      assert.equal(absent.eligible, false);
      assert.equal(absent.fact, null);
      assert.match(absent.reasons.join(' '), /records no value for Nameservers/u);
    }
    // A partial DNS answer, and an answer for another host, stay ineligible.
    assert.equal((await checkDns(dns(savedAt, 'partial'))).eligible, false);
    assert.equal((await checkDns(dns(savedAt), question({ targetHostname: 'www.example.test' }))).eligible, false);
    // The question and baseline match, but the retained DNS answer was observed for another hostname.
    const lookupOther = structuredClone(saved);
    lookupOther.diagnostics.rdap.fetchedAt = '2026-08-10T00:00:00.000Z';
    lookupOther.generatedAt = '2026-08-10T01:00:00.000Z';
    Object.assign(lookupOther, { query: 'www.example.test', inputHostname: 'www.example.test', isSubdomain: true });
    lookupOther.availability = { ...lookupOther.availability, observationHostname: 'www.example.test', dns: dns('2026-08-10T00:00:00.000Z') };
    const otherBytes = new TextEncoder().encode(`${JSON.stringify(lookupOther)}\n`);
    const otherRead = await readRetainedRecheckFacts(new Blob([otherBytes]), { byteLength: otherBytes.byteLength, digestSha256: `sha256:${createHash('sha256').update(otherBytes).digest('hex')}` });
    const otherCandidate = retainedRecheckCandidate(question(), dnsPins, otherRead, NOW);
    assert.equal(otherCandidate.eligible, false);
    assert.match(otherCandidate.reasons.join(' '), /different or unknown hostname/u);
  });

  test('an undated address in a portable export explains only the recorded DNS family and hostname', async () => {
    const dns = {
      status: 'success', records: { a: ['192.0.2.1'] }, diagnostics: { a: { status: 'success', detail: 'records' } },
    };
    const earlier = evidence(BASELINE_AT, lookup => { lookup.availability.dns = { ...dns, observedAt: BASELINE_AT }; });
    const facts = buildLookupReplayCheckpointFacts(await parseLookupEvidenceReplay(earlier.bytes));
    const [pin] = checkpointPinInputs(facts, ['dns.a']);
    const pins = [{ ...pin!, id: 'baseline', createdAt: BASELINE_AT } as CaseEvidencePin];
    for (const [host, answer, reason] of [
      ['example.test', dns, /observation time.*could not be verified/u],
      ['www.example.test', dns, /different.*hostname/u],
      ['example.test', { status: 'skipped' }, /records no value for A address result/u],
    ] as const) {
      const original = evidence(NOW, lookup => {
        Object.assign(lookup, { inputHostname: host, query: host, isSubdomain: host !== lookup.registrableDomain });
        Object.assign(lookup.availability, { observationHostname: host, dns: answer });
      });
      const read = await readRetainedRecheckFacts(new Blob([original.bytes]), original.reference);
      const candidate = retainedRecheckCandidate(question(), pins, read, NOW);
      assert.equal(candidate.eligible, false);
      assert.equal(candidate.fact, null);
      assert.match(candidate.reasons.join(' '), reason);
    }
  });

  test('a retained-prefilled answer is refused when its original is removed before the Case is written', () => {
    const attachment: CaseAttachment = { id: 'later-original', fileName: 'later-evidence.json', mediaType: 'application/json', source: null,
      observedAt: null, retainedAt: BASELINE_AT, digestSha256: `sha256:${'a'.repeat(64)}`, byteLength: 1024 };
    const withOriginal = { ...createCase({ domain: 'example.test' }, BASELINE_AT), attachments: [attachment] };
    // The same expectation the recheck form sends with a retained-prefilled answer.
    const answer = { expectedResponseContext: JSON.stringify(withOriginal), observedEffectReview: { state: 'still_observed', observedAt: '2026-08-10T00:00:00.000Z',
      sourceClass: 'analyst', source: 'Registry RDAP', completeness: 'complete', evidencePinId: null, sightingId: null, followUpAt: null, limitations: [] } };
    const removed = removeCaseAttachment(withOriginal, attachment.id, attachment, '2026-08-11T00:00:00.000Z');
    assert.throws(() => updateCase([removed], removed.id, answer, NOW), /response context changed/u);
    const saved = updateCase([withOriginal], withOriginal.id, answer, NOW).record;
    assert.equal(saved.observedEffects.reviews.length, 1);
  });
});
