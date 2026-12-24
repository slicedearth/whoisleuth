import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';

import {
  formatArchiveInspection,
  inspectWorkspaceArchive,
} from '../cli/archive-inspect.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { parseArchiveContentDigest } from '../cli/archive-content-digest.mts';
import { parseCliArguments } from '../cli/arguments.mts';
import { formatJsonDocument } from '../cli/formatters/json.mts';
import { runCli } from '../cli/runner.mts';
import {
  buildWorkspaceArchive,
  WORKSPACE_ARCHIVE_VERSION,
} from '../frontend/src/lib/analysis/workspace-archive.ts';
import {
  encryptWorkspaceArchive,
} from '../frontend/src/lib/analysis/workspace-archive-crypto.ts';
import { sha256ArtifactDigestV2 } from '../frontend/src/lib/analysis/artifact-integrity.ts';

const NOW = '2026-07-29T10:00:00.000Z';
const DOMAIN = 'review-target.invalid';
const PASSPHRASE = 'fixture archive passphrase';

async function archive(domain = DOMAIN) {
  return buildWorkspaceArchive({
    shortlist: [{
      domain,
      availability: 'unknown',
      mutationTypes: [],
      savedAt: NOW,
    }],
    cases: [{
      id: 'case-one',
      domain,
      status: 'new',
      disposition: 'unreviewed',
      tags: [],
      notes: [{ id: 'note-one', body: 'This private note mentions notes-only.invalid.', createdAt: NOW }],
      source: 'lookup',
      evidenceHistory: [],
      createdAt: NOW,
      updatedAt: NOW,
    }],
  }, { generatedAt: NOW });
}

async function archiveWithUnknownPayload(sectionId: string, payload: unknown) {
  const value = await archive();
  const index = value.manifest.sections.findIndex((section) => section.id === 'settings');
  assert.notEqual(index, -1);
  const original = value.manifest.sections[index];
  assert.ok(original);
  const section = {
    ...value.sections.settings,
    [sectionId]: payload,
  };
  value.manifest.sections[index] = {
    ...original,
    bytes: new TextEncoder().encode(JSON.stringify(section)).byteLength,
    checksum: await sha256ArtifactDigestV2(section),
  };
  value.sections.settings = section;
  return value;
}

describe('offline workspace archive inspection', () => {
  test('preserves independently recorded legacy hashes and selects only the declared form', async () => {
    const fixture = JSON.parse(await readFile(new URL('./fixtures/archive-content-identity-legacy.json', import.meta.url), 'utf8'));
    const legacy = 'sha256:75f4af237d430ac33d29f2431dc23ced06e8ce6281fdb30fd8ee8c00b54ccdc5';
    assert.equal(fixture.legacyContentDigest, legacy);
    const raw = JSON.stringify(fixture.archive);
    const report = await inspectWorkspaceArchive(raw, { expectedContentDigest: legacy });
    assert.equal(report.version, 3);
    assert.equal(report.summary.contentDigestSha256, legacy);
    assert.equal(report.summary.expectedContentDigestCanonicalization, 'sorted-json-v1');
    assert.match(report.summary.contentDigest, /^sorted-json-v2:sha256:[a-f0-9]{64}$/u);
    const current = await inspectWorkspaceArchive(raw, { expectedContentDigest: report.summary.contentDigest });
    assert.equal(current.summary.expectedContentDigestCanonicalization, 'sorted-json-v2');
    assert.match(formatArchiveInspection(current), /Content identity: sorted-json-v2:sha256:/u);
    const args = parseCliArguments(['inspect-archive', '--expect-content-digest', report.summary.contentDigest]);
    assert.equal(args.action, 'inspect-archive');
    if (args.action === 'inspect-archive') assert.equal(args.expectedContentDigest, report.summary.contentDigest);
  });

  test('never falls back to a different canonical form when content has collation-sensitive keys', async () => {
    const raw = JSON.stringify(await archiveWithUnknownPayload('ordering', { a: 1, A: 2, _: 3 }));
    const report = await inspectWorkspaceArchive(raw);
    const legacy = report.summary.contentDigestSha256;
    const current = report.summary.contentDigest;
    assert.notEqual(current, `sorted-json-v2:${legacy}`);
    await assert.rejects(inspectWorkspaceArchive(raw, { expectedContentDigest: `sorted-json-v2:${legacy}` }), /did not match/u);
    await assert.rejects(inspectWorkspaceArchive(raw, { expectedContentDigest: current.slice('sorted-json-v2:'.length) }), /did not match/u);
    assert.equal((await inspectWorkspaceArchive(raw, { expectedContentDigest: current })).summary.contentDigest, current);
  });

  test('rejects unknown, mixed, malformed and oversized digest declarations before reading an archive', async () => {
    const hash = `sha256:${'a'.repeat(64)}`;
    for (const value of [null, undefined, '']) assert.equal(parseArchiveContentDigest(value), null);
    assert.deepEqual(parseArchiveContentDigest(hash), { canonicalization: 'sorted-json-v1', digestSha256: hash });
    assert.deepEqual(parseArchiveContentDigest(`sorted-json-v2:${hash}`), { canonicalization: 'sorted-json-v2', digestSha256: hash });
    for (const value of [7, {}, 'x'.repeat(87), hash.toUpperCase(), `sorted-json-v1:${hash}`, `sorted-json-v3:${hash}`, `sorted-json-v2:sorted-json-v2:${hash}`, `${hash} `]) {
      assert.throws(() => parseArchiveContentDigest(value), /Expected archive content digest/u);
    }
    await assert.rejects(inspectWorkspaceArchive('invalid JSON', { expectedContentDigest: `sorted-json-v3:${hash}` }), /Expected archive content digest/u);
    let reads = 0;
    const code = await runCli(['inspect-archive', 'workspace.json', '--expect-content-digest', `sorted-json-v3:${hash}`], {
      stdout: { write() {} }, stderr: { write() {} },
      readArtifactInput: async () => { reads += 1; throw new Error('must not read'); },
    });
    assert.equal(code, EXIT_CODES.USAGE);
    assert.equal(reads, 0);
  });

  test('summarizes validated sections without printing retained contents', async () => {
    const report = await inspectWorkspaceArchive(JSON.stringify(await archive()));
    assert.equal(report.archive.encrypted, false);
    assert.ok(report.summary.sectionCount > 0);
    assert.ok(report.summary.recordCount >= 2);
    assert.match(report.summary.contentDigestSha256, /^sha256:[a-f0-9]{64}$/u);
    assert.equal(report.archive.version, WORKSPACE_ARCHIVE_VERSION);
    assert.equal(report.archive.readerVersion, WORKSPACE_ARCHIVE_VERSION);
    assert.equal(report.search.requested, false);
    const terminal = formatArchiveInspection(report);
    assert.doesNotMatch(terminal, new RegExp(DOMAIN, 'u'));
    assert.doesNotMatch(terminal, /private note/iu);
  });

  test('uses a stable content identity across formatting and enforces an expected digest', async () => {
    const value = await archive();
    const compact = await inspectWorkspaceArchive(JSON.stringify(value));
    const formatted = await inspectWorkspaceArchive(JSON.stringify(value, null, 2), {
      expectedContentDigest: compact.summary.contentDigestSha256,
    });
    assert.equal(formatted.summary.contentDigestSha256, compact.summary.contentDigestSha256);
    await assert.rejects(
      inspectWorkspaceArchive(JSON.stringify(value), {
        expectedContentDigest: `sha256:${'0'.repeat(64)}`,
      }),
      /did not match/iu,
    );
  });

  test('reports saved view inventory without exposing names or searching retained filter text', async () => {
    const value = await buildWorkspaceArchive({ caseViews: {
      schema: 'whoisleuth.case-views', version: 1, views: [{
        id: 'private-view', name: 'Confidential review queue', createdAt: NOW, updatedAt: NOW,
        filters: { status: 'monitoring', disposition: 'suspicious', search: DOMAIN, sort: 'updated' },
      }],
    } }, { generatedAt: NOW });
    const report = await inspectWorkspaceArchive(JSON.stringify(value), { search: DOMAIN, reveal: true });
    assert.equal(report.sections.find(section => section.id === 'caseViews')?.recordCount, 1);
    assert.equal(report.search.matchCount, 0);
    assert.doesNotMatch(JSON.stringify(report), /Confidential review queue|review-target\.invalid/u);
    assert.doesNotMatch(formatArchiveInspection(report), /Confidential review queue|review-target\.invalid/u);
  });

  test('searches only exact allowlisted fields and redacts matches by default', async () => {
    const raw = JSON.stringify(await archive());
    const redacted = await inspectWorkspaceArchive(raw, { search: DOMAIN });
    assert.ok(redacted.search.matchCount >= 2);
    assert.equal(redacted.search.revealValues, false);
    assert.ok(redacted.search.results.every((result) => result.value === undefined));
    assert.doesNotMatch(JSON.stringify(redacted), new RegExp(DOMAIN, 'u'));
    assert.doesNotMatch(JSON.stringify(redacted), /private note/iu);

    const revealed = await inspectWorkspaceArchive(raw, { search: DOMAIN, reveal: true });
    assert.equal(revealed.search.revealValues, true);
    assert.ok(revealed.search.results.some((result) => result.value === DOMAIN));
    assert.ok(raw.includes('notes-only.invalid'));
    const privateNoteSearch = await inspectWorkspaceArchive(raw, { search: 'notes-only.invalid', reveal: true });
    assert.equal(privateNoteSearch.search.requested, true);
    assert.equal(privateNoteSearch.search.matchCount, 0);
    assert.equal(privateNoteSearch.search.truncated, false);
    assert.doesNotMatch(JSON.stringify(privateNoteSearch), /notes-only\.invalid/u);
  });

  test('requires explicit authenticated decryption for encrypted archives', async () => {
    const encrypted = await encryptWorkspaceArchive(await archive(), PASSPHRASE);
    const raw = JSON.stringify(encrypted);
    await assert.rejects(inspectWorkspaceArchive(raw), /requires.*passphrase/iu);
    const report = await inspectWorkspaceArchive(raw, {
      passphrase: PASSPHRASE,
      search: DOMAIN,
    });
    assert.equal(report.archive.encrypted, true);
    assert.ok(report.search.matchCount >= 2);
  });

  test('runs through the CLI with redacted output by default', async () => {
    let stdout = '';
    let stderr = '';
    const code = await runCli([
      'inspect-archive',
      'workspace.json',
      '--search',
      DOMAIN,
      '--json',
    ], {
      stdout: { write(value) { stdout += value; } },
      stderr: { write(value) { stderr += value; } },
      readArtifactInput: async () => JSON.stringify(await archive()),
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(stderr, '');
    assert.equal(JSON.parse(stdout).search.matchCount >= 2, true);
    assert.doesNotMatch(stdout, new RegExp(DOMAIN, 'u'));
  });

  test('keeps terminal, quiet, empty, and passphrase-file boundaries explicit', async () => {
    const document = JSON.stringify(await archive());
    let terminal = '';
    assert.equal(await runCli(['inspect-archive', 'workspace.json', '--no-color'], {
      stdout: { write(value) { terminal += value; } },
      stderr: { write() {} },
      readArtifactInput: async () => document,
    }), EXIT_CODES.SUCCESS);
    assert.match(terminal, /Workspace archive inspection/iu);

    let quiet = '';
    assert.equal(await runCli(['inspect-archive', 'workspace.json', '--quiet'], {
      stdout: { write(value) { quiet += value; } },
      stderr: { write() {} },
      readArtifactInput: async () => document,
    }), EXIT_CODES.SUCCESS);
    assert.equal(quiet, '');

    let emptyError = '';
    assert.equal(await runCli(['inspect-archive', 'workspace.json'], {
      stdout: { write() {} },
      stderr: { write(value) { emptyError += value; } },
      readArtifactInput: async () => '',
    }), EXIT_CODES.USAGE);
    assert.match(emptyError, /requires one workspace archive/u);

    let passphraseError = '';
    assert.equal(await runCli(['inspect-archive', 'workspace.json', '--passphrase-file', 'passphrase.txt'], {
      stdout: { write() {} },
      stderr: { write(value) { passphraseError += value; } },
      readArtifactInput: async () => document,
      readPassphraseFile: async () => 'two\nlines\n',
    }), EXIT_CODES.USAGE);
    assert.match(passphraseError, /exactly one non-empty UTF-8 line/u);
  });

  test('keeps archive comparisons and bounded search failures separate from structural errors', async () => {
    const input = JSON.stringify(await archive());
    const oversized = JSON.stringify(await archiveWithUnknownPayload('wide', Array.from({ length: 5_001 }, () => ({}))));
    const digest = 'sha256:' + 'a'.repeat(64);
    const cases = [
      [input, ['--expect-content-digest', digest], /digest did not match/iu],
      [input, ['--search', 'absent.invalid', '--require-match'], /no exact canonical match/iu],
      [oversized, ['--search', 'absent.invalid', '--require-match'], /configured bound.*could be established/iu],
      [input, ['--search', '...'], /enter a hostname or IP address/iu],
      [input, ['--search', 'absent.invalid/private'], /enter a hostname or IP address/iu],
      [input, ['--search', 'private note', '--reveal'], /enter a hostname or IP address/iu],
      [input, ['--search', 'absent.invalid/private', '--require-match'], /enter a hostname or IP address/iu],
    ] as const;
    for (const [raw, args, reason] of cases) {
      for (const output of [[], ['--json']]) {
        let stdout = '', stderr = '';
        const code = await runCli(['inspect-archive', 'sensitive.json', ...args, ...output], {
          stdout: { write(value) { stdout += value; } },
          stderr: { write(value) { stderr += value; } },
          readArtifactInput: async () => raw,
        });
        assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
        assert.equal(stdout, '');
        assert.match(stderr, reason);
        assert.doesNotMatch(stderr, /structure or limits|export it again|absent\.invalid|private|sensitive\.json/iu);
        assert.ok(!stderr.includes(digest) && !stderr.includes(DOMAIN));
      }
    }
  });

  test('canonicalizes IDN searches and can require an exact match for automation', async () => {
    const ascii = 'xn--bcher-kva.invalid';
    const report = await inspectWorkspaceArchive(JSON.stringify(await archive(ascii)), {
      search: 'bücher.invalid',
      requireMatch: true,
    });
    assert.ok(report.search.matchCount >= 2);
    await assert.rejects(
      inspectWorkspaceArchive(JSON.stringify(await archive()), {
        search: 'missing.invalid',
        requireMatch: true,
      }),
      /no exact canonical match/iu,
    );
  });

  test('discloses object, array, and depth traversal bounds as inconclusive', async () => {
    const objectPayload = Object.fromEntries([
      ...Array.from({ length: 300 }, (_, index) => [`filler-${index}`, {}]),
      ['omitted', { domain: 'omitted.invalid' }],
    ]);
    const arrayPayload = [
      ...Array.from({ length: 5_000 }, () => ({})),
      { domain: 'omitted.invalid' },
    ];
    let depthPayload: Record<string, unknown> = { domain: 'omitted.invalid' };
    for (let depth = 0; depth < 17; depth += 1) depthPayload = { nested: depthPayload };

    for (const [label, payload] of [
      ['object', objectPayload],
      ['array', arrayPayload],
      ['depth', depthPayload],
    ] as const) {
      const raw = JSON.stringify(await archiveWithUnknownPayload(`future-${label}`, payload));
      const report = await inspectWorkspaceArchive(raw, { search: 'omitted.invalid' });
      assert.equal(report.search.matchCount, 0, label);
      assert.equal(report.search.truncated, true, label);
      assert.match(report.limitations.join('\n'), /zero retained matches is inconclusive/iu, label);
      await assert.rejects(
        inspectWorkspaceArchive(raw, {
          search: 'omitted.invalid',
          requireMatch: true,
        }),
        /configured bound.*could be established/iu,
        label,
      );
    }
  });

  test('keeps exact object, array, and depth boundary values searchable', async () => {
    const objectPayload = Object.fromEntries([
      ...Array.from({ length: 299 }, (_, index) => [`filler-${index}`, {}]),
      ['retained', { domain: 'retained.invalid' }],
    ]);
    const arrayPayload = [
      ...Array.from({ length: 4_999 }, () => ({})),
      { domain: 'retained.invalid' },
    ];
    let depthPayload: Record<string, unknown> = { domain: 'retained.invalid' };
    for (let depth = 0; depth < 15; depth += 1) depthPayload = { nested: depthPayload };

    for (const [label, payload] of [
      ['object', objectPayload],
      ['array', arrayPayload],
      ['depth', depthPayload],
    ] as const) {
      const report = await inspectWorkspaceArchive(
        JSON.stringify(await archiveWithUnknownPayload(`future-${label}`, payload)),
        { search: 'retained.invalid', requireMatch: true },
      );
      assert.equal(report.search.matchCount, 1, label);
      assert.equal(report.search.truncated, false, label);
    }
  });

  test('sanitizes archive-derived revealed values', async () => {
    const controls = '\u007f\u009b\u00ad\u034f\u180e\u200b\u2028\u2029\u202e\ufe0f\u{e007f}';
    const report = await inspectWorkspaceArchive(
      JSON.stringify(await archiveWithUnknownPayload('future-controls', {
        domain: 'visible\u00ad.invalid',
      })),
      { search: 'visible.invalid', reveal: true },
    );
    assert.equal(report.search.matchCount, 1);
    const hostileReport = {
      ...report,
      search: {
        ...report.search,
        results: report.search.results.map((result) => ({
          ...result,
          value: `visible${controls}.invalid`,
        })),
      },
    };
    const terminal = formatArchiveInspection(hostileReport);
    assert.doesNotMatch(terminal, /[\u007f-\u009f\u2028\u2029]|\p{Default_Ignorable_Code_Point}/u);

    const json = formatJsonDocument(hostileReport);
    assert.doesNotMatch(json, /[\u007f-\u009f\u2028\u2029]|\p{Default_Ignorable_Code_Point}/u);
    const parsed = JSON.parse(json);
    assert.equal(parsed.search.results.some((result: { value?: string }) => result.value?.includes(controls)), true);
  });

  test('matches only standalone target identities and does not descend into private subtrees', async () => {
    const raw = JSON.stringify(await archiveWithUnknownPayload('future-identities', {
      selected: { domain: 'Standalone.Invalid.' },
      urlLike: { query: 'standalone.invalid/path?ref=fixture' },
      notes: [{ hostname: 'standalone.invalid' }],
      contacts: { domain: 'standalone.invalid' },
      rawRdap: { target: 'standalone.invalid' },
    }));
    const report = await inspectWorkspaceArchive(raw, { search: 'standalone.invalid', reveal: true, requireMatch: true });
    assert.equal(report.search.matchCount, 1);
    assert.equal(report.search.results[0]?.value, 'standalone.invalid');
    await assert.rejects(inspectWorkspaceArchive(raw, { search: 'standalone.invalid/path?ref=fixture', requireMatch: true }), /enter a hostname or IP address/iu);
  });
});
