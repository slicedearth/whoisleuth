import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import * as fc from 'fast-check';

import {
  CliUsageError,
  MAX_CLI_ARGUMENT_LENGTH,
  MAX_CLI_ARGUMENTS,
  parseCliArguments,
} from '../cli/arguments.mts';
import { buildCliCasePack, verifyCliCasePack } from '../cli/case-pack.mts';
import { readCaseAttachments } from '../packages/cases/case-attachment-model.mts';
import { normalizeEvidenceHistory } from '../packages/cases/case-evidence-model.mts';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { buildCaseExport, serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { parseLookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import {
  normalizeBulkSessionStore,
  serializeBulkSessionStore,
} from '../frontend/src/lib/analysis/bulk-session-model.ts';
import {
  WORKSPACE_ARCHIVE_SECTION_IDS,
  buildWorkspaceArchive,
  readWorkspaceArchive,
} from '../frontend/src/lib/analysis/workspace-archive.ts';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { CURRENT_CASE_TIME, currentCaseFixture } from './support/current-case.mts';

const GENERATED_AT = '2026-08-03T00:00:00.000Z';

describe('saved-data and CLI contract properties', () => {
  test('keeps arbitrary CLI argument parsing bounded, pure, and explicitly rejected', async () => {
    await fc.assert(fc.property(
      fc.array(fc.string({ unit: 'binary', maxLength: MAX_CLI_ARGUMENT_LENGTH + 4 }), {
        maxLength: MAX_CLI_ARGUMENTS + 4,
      }),
      (argv) => {
        const original = structuredClone(argv);
        try {
          const parsed = parseCliArguments(argv);
          assert.equal(typeof parsed.action, 'string');
          assert.ok(JSON.stringify(parsed).length < 100_000);
        } catch (error) {
          assert.ok(error instanceof CliUsageError);
          assert.ok(error.message.length <= 500);
        }
        assert.deepEqual(argv, original);
      },
    ), fastCheckParameters(250));
  });

  test('normalizes arbitrary JSON-compatible Bulk stores idempotently', async () => {
    await fc.assert(fc.property(fc.jsonValue({ maxDepth: 4 }), (value) => {
      const normalized = normalizeBulkSessionStore(value);
      assert.deepEqual(normalizeBulkSessionStore(normalized), normalized);
      const serialized = serializeBulkSessionStore(value);
      assert.deepEqual(normalizeBulkSessionStore(JSON.parse(serialized)), normalized);
      assert.equal(serializeBulkSessionStore(JSON.parse(serialized)), serialized);
    }), fastCheckParameters(200));
  });

  test('round-trips Case scope and collection limits without sharing private evidence', async () => {
    const receipt = parseLookupCollectionReceipt(JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8')).collectionReceipt);
    assert.ok(receipt);
    const later = '2026-09-02T00:00:00.000Z';
    const domain = 'example.test';
    const child = `login.${domain}`;
    const noteTexts = fc.array(fc.constantFrom('a', ' ', '"', '\\', '\n', 'é', '中', '🔎'), { maxLength: 24 })
      .map(characters => characters.join(''));

    await fc.assert(fc.property(fc.record({
      notes: fc.array(noteTexts, { minLength: 1, maxLength: 4 }),
      servers: fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { minLength: 1, maxLength: 5 }),
      observedPassword: fc.boolean(),
      limited: fc.constantFrom('partial', 'unavailable', 'unknown'),
    }), ({ notes: texts, servers, observedPassword, limited }) => {
      const notes = texts.map((text, index) => ({ id: `note-${index}`, body: `Private note: ${text}!`, createdAt: CURRENT_CASE_TIME }));
      const nameservers = servers.map(number => `ns${number}.example.test`);
      const attachments = [{ id: 'original', fileName: 'private-original.pdf', mediaType: 'application/pdf',
        byteLength: 48, digestSha256: `sha256:${'d'.repeat(64)}`, source: null, observedAt: null, retainedAt: later }];
      const captures = [
        { capturedAt: CURRENT_CASE_TIME, source: 'lookup', inputHostname: child, observationHostname: child, scanDepth: 'deep',
          availability: 'registered', nameservers, hasPasswordField: observedPassword, collectionReceipt: receipt,
          webCollectionQuality: capturedWebCollectionQuality('complete', 'complete') },
        { capturedAt: later, source: 'lookup', inputHostname: domain, observationHostname: domain, scanDepth: 'deep',
          availability: 'registered', nameservers, hasPasswordField: false,
          webCollectionQuality: capturedWebCollectionQuality(limited, 'unknown') },
      ];
      const admittedAttachments = readCaseAttachments(attachments);
      assert.ok(admittedAttachments);
      const fixture = currentCaseFixture({ domain, updatedAt: later, notes, attachments: admittedAttachments,
        evidenceHistory: normalizeEvidenceHistory(captures, { caseDomain: domain }) });
      const original = structuredClone(fixture);
      const stored = serializeCaseStore([fixture]);
      const restored = normalizeCaseStore(JSON.parse(stored)).cases[0]!;
      assert.deepEqual(restored.notes, notes);
      assert.deepEqual(restored.attachments, attachments);
      assert.deepEqual(restored.evidenceHistory[0]?.collectionReceipt, receipt);
      assert.equal(serializeCaseStore([restored]), stored);

      const equivalent = normalizeEvidenceHistory([...captures].reverse().map(capture => ({ ...capture,
        nameservers: [...[...nameservers].reverse().map(server => `${server.toUpperCase()}.`), nameservers[0]],
      })), { caseDomain: domain });
      assert.equal(serializeCaseStore([{ ...fixture, evidenceHistory: equivalent }]), stored);

      const exported = buildCaseExport([restored], later);
      const sortedNameservers = [...nameservers].sort();
      const expectedEvidence = [
        [child, CURRENT_CASE_TIME, 'complete', observedPassword, sortedNameservers],
        [domain, later, limited, null, sortedNameservers],
      ];
      const retainedEvidence = (record: typeof restored) => record.evidenceHistory.map(snapshot => [
        snapshot.observationHostname, snapshot.capturedAt, snapshot.webCollectionQuality?.page, snapshot.hasPasswordField, snapshot.nameservers,
      ]);
      assert.deepEqual(retainedEvidence(restored), expectedEvidence);
      for (const audience of ['trusted', 'public'] as const) {
        const pack = JSON.parse(JSON.stringify(buildCliCasePack(JSON.stringify(exported), { audience, reviewed: true }, later)));
        assert.deepEqual(verifyCliCasePack(pack), { caseCount: 1 });
        assert.doesNotMatch(JSON.stringify(pack), /Private note:|private-original\.pdf|"collectionReceipt"/u);
        assert.deepEqual(retainedEvidence(normalizeCaseStore(pack).cases[0]!), expectedEvidence);
      }
      assert.deepEqual(fixture, original);
    }), { ...fastCheckParameters(24, 0x0ca5e), examples: [[{
      notes: ['é "quote"\\\n'], servers: [2, 1], observedPassword: false, limited: 'unknown',
    }]] });
  });

  test('round-trips bounded workspace settings through every declared archive section', async () => {
    await fc.assert(fc.property(
      fc.constantFrom('dark', 'light', 'system'),
      fc.string({ unit: 'binary', maxLength: 140 }),
      async (theme, activeProfileId) => {
        const archive = await buildWorkspaceArchive({
          settings: { theme, activeProfileId },
        }, { generatedAt: GENERATED_AT });
        const parsed = await readWorkspaceArchive(archive);
        assert.equal(parsed.generatedAt, GENERATED_AT);
        assert.deepEqual(parsed.sections.map(({ id }) => id), [...WORKSPACE_ARCHIVE_SECTION_IDS]);
        assert.ok(parsed.sections.every(({ status }) => status === 'ready'));
      },
    ), fastCheckParameters(20));
  });
});
