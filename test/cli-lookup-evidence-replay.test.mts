import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { buildCliLookupEvidenceDiff, buildCliLookupEvidenceDiffPanels, CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA, formatCliLookupEvidenceDiff } from '../cli/lookup-evidence-diff.mts';
import { buildCliLookupEvidenceView, buildCliLookupEvidenceViewPanels, CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA } from '../cli/lookup-evidence-replay.mts';
import { EventEmitter } from 'node:events';
import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { buildLookupEvidence } from '../frontend/src/lib/analysis/evidence-export.ts';
import { parseLookupEvidenceReplay } from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import { buildLookupEvidenceReplayDiff } from '../frontend/src/lib/analysis/lookup-evidence-replay-diff.ts';

const EARLIER = '2026-08-01T00:00:00.000Z';
const LATER = '2026-08-08T00:00:00.000Z';
const saved = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v1.json', import.meta.url), 'utf8'));

async function files(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'whoisleuth-evidence-diff-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return async (name: string, value: string) => {
    const path = join(root, name);
    await writeFile(path, value, { mode: 0o600 });
    return path;
  };
}

async function cli(args: string[], now = LATER) {
  let stdout = '', stderr = '';
  const code = await runCli(args, { now: () => now, stdout: { write: (value: string) => { stdout += value; } },
    stderr: { write: (value: string) => { stderr += value; } } });
  return { code, stdout, stderr };
}

async function cliExport(file: Awaited<ReturnType<typeof files>>, name: string, lookup: unknown, now: string) {
  const result = await cli(['export', await file(`${name}-lookup.json`, JSON.stringify(lookup))], now);
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  return result.stdout;
}

const laterLookup = () => {
  const value = structuredClone(saved);
  value.rdap.parsed.nameservers = ['ns2.example.test'];
  return value;
};

test('diff compares a browser evidence download with a CLI export exactly as browser replay does', async t => {
  const file = await files(t);
  // A browser download and a CLI export of a later observation, from the same shared builder.
  const browserDownload = `${JSON.stringify(buildLookupEvidence(saved, { generatedAt: EARLIER, idnAnalysis: null }), null, 2)}\n`;
  const cliEvidence = await cliExport(file, 'later', laterLookup(), LATER);
  const result = await cli(['diff', await file('earlier.json', browserDownload), await file('later.json', cliEvidence), '--json']);
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const document = JSON.parse(result.stdout);
  assert.equal(document.schema, CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA);
  assert.equal(document.target, 'example.test');
  assert.equal(document.left.exportedAt, EARLIER);
  assert.equal(document.right.exportedAt, LATER);

  const browser = buildLookupEvidenceReplayDiff(
    await parseLookupEvidenceReplay(browserDownload, { includePublishedNameservers: true }),
    await parseLookupEvidenceReplay(cliEvidence, { includePublishedNameservers: true }),
  );
  assert.deepEqual(document.comparison.rows, JSON.parse(JSON.stringify(browser.rows)));
  assert.deepEqual(document.comparison.counts, browser.counts);
  assert.ok(document.comparison.counts.observedChanges >= 1);
  assert.equal(document.comparison.rows.find((row: { id: string }) => row.id === 'fact:registration.nameservers')?.kind, 'observed_change');

  const terminal = await cli(['diff', await file('earlier-2.json', browserDownload), await file('later-2.json', cliEvidence)]);
  assert.equal(terminal.code, EXIT_CODES.SUCCESS, terminal.stderr);
  assert.match(terminal.stdout, /^Lookup evidence comparison\n/u);
  assert.match(terminal.stdout, /\[observed change\]/u);
  assert.doesNotMatch(terminal.stdout, /\[unchanged\]/u);
});

test('evidence diff keeps the given order instead of inferring observation order from export time', async t => {
  const file = await files(t);
  // The left observation was exported later than the right one; neither export time is an observation time.
  const left = await file('left.json', await cliExport(file, 'left', laterLookup(), LATER));
  const right = await file('right.json', await cliExport(file, 'right', saved, EARLIER));
  const result = await cli(['diff', left, right, '--json']);
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const document = JSON.parse(result.stdout);
  assert.deepEqual([document.left.exportedAt, document.right.exportedAt], [LATER, EARLIER]);
  const nameservers = document.comparison.rows.find((row: { id: string }) => row.id === 'fact:registration.nameservers');
  assert.deepEqual([nameservers.left, nameservers.right], ['ns2.example.test', 'ns1.example.test']);
  const terminal = await cli(['diff', left, right]);
  assert.equal(terminal.code, EXIT_CODES.SUCCESS, terminal.stderr);
  assert.match(terminal.stdout, new RegExp(`^Left export {6}exported ${LATER}`, 'mu'));
  assert.match(terminal.stdout, /^ {2}Left: {2}ns2\.example\.test\n {2}Right: ns1\.example\.test$/mu);
  const marked = formatCliLookupEvidenceDiff(document, [], false, 40);
  assert.match(marked, /Left: {2}ns2\.example\.test\n {11}\^\n {2}Right: ns1\.example\.test\n {11}\^\n/u);
  const panels = buildCliLookupEvidenceDiffPanels(document);
  assert.ok(panels[1]!.differenceStarts?.size);
  assert.ok(panels.slice(2).every(panel => !panel.differenceStarts?.size));
  assert.doesNotMatch(terminal.stdout, /Earlier|Later/u);
});

test('text profiles keep portable source clocks separate from export time and the submitted query', async t => {
  const file = await files(t);
  const prepare = (fetchedAt: string, generatedAt: string) => {
    const lookup = structuredClone(saved);
    lookup.rdap.fetchedAt = fetchedAt;
    return JSON.stringify(buildLookupEvidence(lookup, { generatedAt, idnAnalysis: null }));
  };
  const left = await file('left.json', prepare('2026-07-22T00:00:00.000Z', EARLIER));
  const right = await file('right.json', prepare('2026-07-22T04:00:00.000Z', LATER));
  const view = await cli(['view', left, '--plain']);
  assert.equal(view.code, EXIT_CODES.SUCCESS, view.stderr);
  assert.match(view.stdout, /exported: 2026-08-01[\s\S]*rdap: success; observed: 2026-07-22/u);
  assert.doesNotMatch(view.stdout, /observed: 2026-08-01|submitted-query|left\.json/u);
  for (const flag of ['--linear', '--plain']) {
    const result = await cli(['diff', left, right, flag]);
    assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
    assert.match(result.stdout, /Observed: left 2026-07-22.*right 2026-07-22.*elapsed 4h/u);
    assert.doesNotMatch(result.stdout, /elapsed 7d|submitted-query|\u001b/u);
  }
});

test('portable diff qualifies the complete published nameserver set before comparing it', async t => {
  const file = await files(t);
  const common = Array.from({ length: 12 }, (_, index) => `ns${index}.example.test`);
  const baseline = [...common, 'ns.old.example.test'];
  function capture(nameservers: string[], status = 'success', truncated = false, domain = 'example.test') {
    const lookup = structuredClone(saved);
    Object.assign(lookup.rdap.parsed, { domain, nameservers, nameserversTruncated: truncated });
    lookup.diagnostics.rdap.status = status;
    return JSON.stringify(buildLookupEvidence(lookup, { generatedAt: EARLIER }));
  }
  const original = await file('original.json', capture(baseline));
  for (const [description, right, kind] of [
    ['permuted', capture([...baseline].reverse().map(name => `${name.toUpperCase()}.`)), 'unchanged'],
    ['new tail', capture([...common, 'ns.new.example.test']), 'observed_change'],
    ['partial', capture(common, 'partial'), 'collection_quality_difference'],
    ['truncated', capture(common, 'success', true), 'collection_quality_difference'],
    ['wrong publication', capture(common, 'success', false, 'other.test'), 'collection_quality_difference'],
  ] as const) {
    const result = await cli(['diff', original, await file(`${description}.json`, right), '--json']);
    assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
    const row = JSON.parse(result.stdout).comparison.rows.find((candidate: { id: string }) => candidate.id === 'fact:registration.nameservers');
    assert.equal(row?.kind, kind, description);
    if (description === 'new tail') {
      assert.match(row.left, /ns\.old\.example\.test/u);
      assert.match(row.right, /ns\.new\.example\.test/u);
    }
  }
  const view = await cli(['view', original, '--json']);
  assert.equal(view.code, EXIT_CODES.SUCCESS, view.stderr);
  assert.equal(JSON.parse(view.stdout).replay.publishedNameservers, undefined, 'the comparison set is not part of the view contract');
});

test('evidence diff does not report an uncollected page result as an observed change', async t => {
  const file = await files(t);
  // A complete page capture followed by an unavailable one whose fallback cue is false.
  const capture = (page: 'complete' | 'unavailable', hasPasswordField: boolean, observedAt: string) => {
    const lookup = structuredClone(saved);
    lookup.generatedAt = observedAt;
    Object.assign(lookup.availability, {
      hasPasswordField,
      pageIdentity: page === 'complete' ? { status: 'success', complete: true, observedAt } : { status: 'unavailable', observedAt },
      webCollectionQuality: { version: 1, page, favicon: 'unknown', combined: page === 'complete' ? 'partial' : 'unavailable' },
    });
    return `${JSON.stringify(buildLookupEvidence(lookup, { generatedAt: observedAt, idnAnalysis: null }))}\n`;
  };
  const complete = capture('complete', true, EARLIER), unavailable = capture('unavailable', false, LATER);
  const replay = await parseLookupEvidenceReplay(unavailable);
  assert.equal(replay.webCollection?.page, 'unavailable');
  assert.equal(replay.facts.find(fact => fact.id === 'page.password-field'), undefined, 'a fallback false is not an observed absence');
  assert.ok(replay.limitations.some(item => /Page collection was unavailable/u.test(item)));

  const result = await cli(['diff', await file('complete.json', complete), await file('unavailable.json', unavailable), '--json']);
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const rows: Array<{ id: string; kind: string; left: string; right: string }> = JSON.parse(result.stdout).comparison.rows;
  assert.equal(rows.find(row => row.id === 'source:page-identity')?.kind, 'collection_quality_difference');
  const password = rows.find(row => row.id === 'fact:page.password-field');
  assert.deepEqual([password?.kind, password?.left, password?.right], ['collection_quality_difference', 'true', 'not recorded']);
  assert.ok(rows.every(row => !row.id.startsWith('fact:page.') || row.kind !== 'observed_change'));
  // The browse summary counts the same disjoint rows its panels list; JSON and text keep the versioned bucket.
  const document = await buildCliLookupEvidenceDiff(complete, unavailable, LATER);
  assert.equal(JSON.parse(result.stdout).comparison.counts.collectionDifferences, 2);
  assert.equal(document.comparison.counts.collectionDifferences, 2);
  assert.match(formatCliLookupEvidenceDiff(document), /^Collection limits {2}2$/mu);
  const panels = Object.fromEntries(buildCliLookupEvidenceDiffPanels(document).map(panel => [panel.id, panel.lines]));
  const listed = (id: string) => panels[id]!.filter(line => /^\S.* \[[a-z -]+\]$/u.test(line)).length;
  assert.deepEqual([listed('observed'), listed('collection'), listed('interpretation'), listed('unresolved')], [0, 1, 0, 1]);
  assert.ok(panels.unresolved!.some(line => line.endsWith('[not comparable]')));
  assert.ok(panels.summary!.includes(`Observed changes ${listed('observed')} · collection differences ${listed('collection')} · interpretation differences ${listed('interpretation')} · not comparable ${listed('unresolved')}`));

  // Complete observed absence on both sides remains an observed change.
  const absent = await parseLookupEvidenceReplay(capture('complete', false, LATER));
  const observed = buildLookupEvidenceReplayDiff(await parseLookupEvidenceReplay(complete), absent);
  assert.equal(observed.rows.find(row => row.id === 'fact:page.password-field')?.kind, 'observed_change');
});

test('page results are qualified on both sides before values are compared, with or without retained quality', async () => {
  // Exports without optional retained quality fall back to the page identity source's own completeness.
  const capture = (page: Record<string, unknown>, hasPasswordField: boolean, observedAt: string, quality?: string, capturedAt = observedAt) => {
    const lookup = structuredClone(saved);
    lookup.generatedAt = capturedAt;
    Object.assign(lookup.availability, {
      hasPasswordField, pageIdentity: { ...page, observedAt },
      ...(quality ? { webCollectionQuality: { version: 1, page: quality, favicon: 'complete', combined: quality === 'complete' ? 'complete' : 'partial' } } : {}),
    });
    return parseLookupEvidenceReplay(`${JSON.stringify(buildLookupEvidence(lookup, { generatedAt: observedAt, idnAnalysis: null }))}\n`);
  };
  const kind = async (left: ReturnType<typeof capture>, right: ReturnType<typeof capture>) =>
    buildLookupEvidenceReplayDiff(await left, await right).rows.find(row => row.id === 'fact:page.password-field');
  const complete = { status: 'success', complete: true };

  const unavailable = await capture({ status: 'unavailable' }, false, LATER);
  assert.equal(unavailable.webCollection, undefined);
  assert.equal(unavailable.facts.find(fact => fact.id === 'page.password-field'), undefined);
  assert.equal((await kind(capture(complete, true, EARLIER), Promise.resolve(unavailable)))?.kind, 'collection_quality_difference');
  // A page source without an explicit completeness flag does not prove an observed absence either.
  assert.equal((await kind(capture(complete, true, EARLIER), capture({ status: 'success' }, false, LATER)))?.kind, 'collection_quality_difference');
  // Equal values from a partial page are not reported as unchanged.
  const partial = await kind(capture(complete, true, EARLIER, 'complete'), capture({ status: 'partial', complete: false }, true, LATER, 'partial'));
  assert.deepEqual([partial?.kind, partial?.left, partial?.right], ['collection_quality_difference', 'true', 'true']);
  // Explicitly complete page sources remain comparable without retained quality.
  assert.equal((await kind(capture(complete, true, EARLIER), capture(complete, false, LATER)))?.kind, 'observed_change');
  const late = capture(complete, false, LATER, 'complete', EARLIER);
  assert.equal((await kind(capture(complete, true, EARLIER), late))?.kind, 'collection_quality_difference');
  assert.equal((await kind(capture(complete, true, EARLIER), capture(complete, true, LATER)))?.kind, 'unchanged');
});

test('evidence diff refuses mixed, cross-target and browse requests before comparing', async t => {
  const file = await files(t);
  const earlier = await file('earlier.json', await cliExport(file, 'earlier', saved, EARLIER));
  const later = await file('later.json', await cliExport(file, 'later', laterLookup(), LATER));
  const other = JSON.parse(await cliExport(file, 'other', laterLookup(), LATER));
  Object.assign(other.query, { submitted: 'other.example.test', inputHostname: 'other.example.test', registrableDomain: 'other.example.test' });
  const wrongDecision = await file('wrong-decision.json', JSON.stringify(other));
  other.analysis.availability.domain = other.query.registrableDomain;
  const otherEvidence = await file('other.json', JSON.stringify(other));
  const savedLookup = await file('saved.json', JSON.stringify(saved));

  const cases: Array<[string[], RegExp]> = [
    [['diff', savedLookup, later], /Run whoisleuth export on the saved Lookup first/u],
    [['diff', earlier, otherEvidence], /same target/u],
    [['diff', earlier, wrongDecision], /collection contract/u],
    // Without an interactive terminal, the existing browse guard refuses first.
    [['diff', earlier, later, '--browse'], /--browse/u],
    [['diff', earlier, later, '--left-session', 'one'], /Saved-session selectors apply only to Bulk session exports/u],
  ];
  for (const [args, message] of cases) {
    const result = await cli(args);
    assert.equal(result.code, EXIT_CODES.USAGE, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
});

test('view reads a browser evidence download exactly as browser replay does', async t => {
  const file = await files(t);
  const browserDownload = `${JSON.stringify(buildLookupEvidence(saved, { generatedAt: EARLIER, idnAnalysis: null }), null, 2)}\n`;
  const path = await file('evidence.json', browserDownload);
  const result = await cli(['view', path, '--json']);
  assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr);
  const document = JSON.parse(result.stdout);
  assert.equal(document.schema, CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA);
  assert.equal(document.generatedAt, LATER);
  assert.deepEqual(document.replay, JSON.parse(JSON.stringify(await parseLookupEvidenceReplay(browserDownload))));

  const terminal = await cli(['view', path]);
  assert.equal(terminal.code, EXIT_CODES.SUCCESS, terminal.stderr);
  assert.match(terminal.stdout, /^Lookup evidence replay\nTarget {11}example\.test\n/u);
  for (const heading of ['Sources:', 'Normalised facts:', 'Next manual steps:', 'Limitations:']) {
    assert.match(terminal.stdout, new RegExp(`^${heading}$`, 'mu'));
  }
  assert.match(terminal.stdout, new RegExp(`File SHA-256 {5}${document.replay.digestSha256}`, 'u'));

  // A saved Lookup still uses the saved-Lookup reader.
  const lookup = await cli(['view', await file('lookup.json', JSON.stringify(saved)), '--json']);
  assert.equal(lookup.code, EXIT_CODES.SUCCESS, lookup.stderr);
  assert.notEqual(JSON.parse(lookup.stdout).schema, CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA);
});

test('view writes a saved Lookup only as JSON that view can open again', async t => {
  const file = await files(t);
  const lookup = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8'));
  const output = await file('copy.json', 'earlier copy');
  // JSON written for a terminal escapes a line separator from three bytes to six.
  const input = (character: string) => file('large.json', JSON.stringify({ ...lookup, extensionProbe: Array.from({ length: 1_600 }, () => character.repeat(1_000)) }));

  const plain = await input('a');
  const saves = await cli(['view', plain, '--json', '--output', output, '--force']);
  assert.equal(saves.code, EXIT_CODES.SUCCESS, saves.stderr);
  const copy = readFileSync(output, 'utf8');
  assert.equal((await cli(['view', output, '--json'])).stdout, copy);

  const separators = await input('\u2028');
  assert.equal((await cli(['view', separators])).code, EXIT_CODES.SUCCESS, 'the source itself is within the reading limit');
  for (const destination of [[], ['--output', output, '--force']]) {
    const refused = await cli(['view', separators, '--json', ...destination]);
    assert.equal(refused.code, EXIT_CODES.USAGE);
    assert.equal(refused.stdout, '');
    assert.match(refused.stderr, /can be opened again/u);
  }
  assert.equal(readFileSync(output, 'utf8'), copy);
});

test('view reports invalid evidence exports as usage errors without output', async t => {
  const file = await files(t);
  const evidence = JSON.parse(await cliExport(file, 'saved', saved, EARLIER));
  evidence.schemaVersion = 9999;
  const result = await cli(['view', await file('future.json', JSON.stringify(evidence))]);
  assert.equal(result.code, EXIT_CODES.USAGE);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Evidence export:/u);
});

test('browser replay, CLI review and offline verification accept the same marked Lookup evidence bytes', async t => {
  const file = await files(t);
  const plain = await cliExport(file, 'original', saved, EARLIER);
  const marked = `\uFEFF${plain}`;
  const markedPath = await file('marked.json', marked);
  const plainPath = await file('plain.json', plain);
  const digest = (value: string) => createHash('sha256').update(value).digest('hex');
  const browser = await parseLookupEvidenceReplay(new TextEncoder().encode(marked), { expectedSha256: digest(marked) });
  assert.equal(browser.digestVerified, true);

  const view = await cli(['view', markedPath, '--json']);
  assert.equal(view.code, EXIT_CODES.SUCCESS, view.stderr);
  const { replay } = JSON.parse(view.stdout);
  assert.deepEqual(replay, JSON.parse(JSON.stringify({ ...browser, digestVerified: false })));

  const diff = await cli(['diff', markedPath, plainPath, '--json']);
  assert.equal(diff.code, EXIT_CODES.SUCCESS, diff.stderr);
  const comparison = JSON.parse(diff.stdout);
  assert.equal(comparison.left.digestSha256, digest(marked));
  assert.equal(comparison.right.digestSha256, digest(plain));
  assert.equal(comparison.comparison.counts.observedChanges, 0);

  const verification = await verifyOfflineArtifact(marked);
  assert.equal(verification.artifact.kind, 'lookup_evidence');
  assert.equal(verification.state, 'structure_valid');
  assert.equal(verification.summary.inputBytes, Buffer.byteLength(marked));
  await assert.rejects(verifyOfflineArtifact(`\uFEFF${marked}`));
});

class EvidenceBrowserInput extends EventEmitter {
  isTTY = true; isRaw = false; paused = true;
  setRawMode(value: boolean) { this.isRaw = value; }
  resume() { this.paused = false; }
  pause() { this.paused = true; }
  isPaused() { return this.paused; }
}
class EvidenceBrowserOutput extends EventEmitter {
  isTTY = true; columns = 100; rows = 30; value = '';
  write(chunk: string) { this.value += chunk; return true; }
}

test('evidence export panels keep custody time, observation time and difference classes apart', async t => {
  const file = await files(t);
  const earlier = await cliExport(file, 'earlier', saved, EARLIER);
  const later = `${JSON.stringify(buildLookupEvidence(laterLookup(), { generatedAt: LATER, idnAnalysis: null }), null, 2)}\n`;
  const view = buildCliLookupEvidenceViewPanels(await buildCliLookupEvidenceView(later, LATER));
  assert.deepEqual(view.map(panel => panel.id), ['overview', 'sources', 'facts', 'unresolved', 'metadata', 'limits']);
  const overview = view[0]!.lines.join('\n');
  assert.match(overview, /Portable Lookup evidence export \(not a private saved Lookup\)/u);
  assert.match(overview, new RegExp(`Exported {9}${LATER} \\(when the file was made, not when evidence was observed\\)`, 'u'));
  assert.ok(view[1]!.lines.every(line => /observed |observation time not reported/u.test(line)));

  const diff = await buildCliLookupEvidenceDiff(earlier, later, LATER);
  const panels = buildCliLookupEvidenceDiffPanels(diff);
  assert.deepEqual(panels.map(panel => panel.id), ['summary', 'observed', 'collection', 'interpretation', 'unresolved', 'limits']);
  const listed = panels.slice(1, 5).flatMap(panel => panel.lines.filter(line => /^\S.* \[[a-z -]+\]$/u.test(line)));
  const rows = diff.comparison.rows.filter(row => row.kind !== 'unchanged');
  // Every non-unchanged row appears exactly once, in the panel its existing label names.
  assert.equal(listed.length, rows.length);
  for (const [panel, label] of [[panels[1]!, 'observed change'], [panels[2]!, 'collection difference'], [panels[3]!, 'interpretation difference'], [panels[4]!, 'not comparable']] as const) {
    for (const line of panel.lines.filter(entry => /\]$/u.test(entry) && !entry.startsWith(' '))) assert.ok(line.endsWith(`[${label}]`), line);
  }
  assert.match(panels[0]!.lines.join('\n'), /not when evidence was observed; the sides keep the order given/u);
  // The machine and text outputs are unchanged by the panel view.
  assert.equal(formatCliLookupEvidenceDiff(diff).startsWith('Lookup evidence comparison\n'), true);
});

test('view and diff --browse open real evidence exports through the offline command paths without collection', async t => {
  const file = await files(t);
  const earlier = await cliExport(file, 'earlier', saved, EARLIER);
  const later = `${JSON.stringify(buildLookupEvidence(laterLookup(), { generatedAt: LATER, idnAnalysis: null }), null, 2)}\n`;
  for (const argv of [['view', 'later.json', '--browse'], ['diff', 'earlier.json', 'later.json', '--browse']]) {
    const input = new EvidenceBrowserInput();
    const output = new EvidenceBrowserOutput();
    let stderr = '';
    let reads = 0;
    input.resume = () => {
      input.paused = false;
      queueMicrotask(() => input.emit('data', '/ns2.example.test\r'));
      queueMicrotask(() => input.emit('data', 'q'));
    };
    const code = await runCli(argv, {
      stdin: input as never, stdout: output as never, stderr: { write: (value: string) => { stderr += value; } } as never,
      environment: { TERM: 'xterm' }, now: () => LATER,
      readDiffInput: async (source: string) => { reads += 1; return source === 'earlier.json' ? earlier : later; },
      runUnifiedLookup: () => assert.fail('Offline evidence browsing must not collect'),
    } as never);
    assert.equal(code, EXIT_CODES.SUCCESS, stderr);
    assert.equal(reads, argv[0] === 'view' ? 1 : 2);
    assert.match(output.value, argv[0] === 'view' ? /Portable Lookup evidence export/u : /Two portable Lookup evidence exports/u);
    if (argv[0] === 'diff') assert.match(output.value, /Left: .* │ .*Right:/u);
    assert.match(output.value, /ns2\.example\.test/u);
    assert.equal(input.isRaw, false);
  }
});
